/* ============================================================
 * 鸣潮可视化排轴器 · 角色与队伍
 *
 * 角色列表（按属性 / 星级 / 武器折叠分类 / 搜索 / 过滤）
 * 角色详情入口、队伍效应与机制概览、配队推荐、一键生成推荐轴
 * 技能面板已拆分到 app-skills-panel.js。
 *
 * 依赖主程序通过 init(bridge) 注入：队伍读写、渲染、Toast。
 * ============================================================ */

const AppRoster = (function () {
  'use strict';

  let ctx = null;

  let detailCharId = null;

  // 角色列表：分类维度 + 折叠状态 + 搜索
  let categoryMode = 'element';      // element = 属性 / rarity = 星级 / weapon = 武器
  let expandedCategories = new Set();
  let avatarObserver = null;
  let searchKeyword = '';

  const CATEGORY_MODES = [
    { id: 'element', label: '属性' },
    { id: 'rarity', label: '星级' },
    { id: 'weapon', label: '武器' }
  ];

  function init(bridge) {
    ctx = bridge;
    const view = readView();
    categoryMode = view.category;
    expandedCategories = new Set(view.expanded);
    AppRosterMechanics.init({ els: ctx.els, getTeam: () => ctx.getTeam() });
  }

  function team() { return ctx.getTeam(); }

  /* ---------- 角色列表：分类折叠 ---------- */

  function readView() {
    let raw = null;
    try { raw = Storage.getSettings().rosterView; } catch (e) { raw = null; }
    const view = raw && typeof raw === 'object' ? raw : {};
    return {
      category: view.category === 'rarity' || view.category === 'weapon' ? view.category : 'element',
      expanded: Array.isArray(view.expanded) ? view.expanded.filter(k => typeof k === 'string') : []
    };
  }

  function saveView() {
    try {
      Storage.saveSettings({
        rosterView: { category: categoryMode, expanded: Array.from(expandedCategories) }
      });
    } catch (e) { /* 存储失败不影响使用 */ }
  }

  // 按当前分类维度把角色分桶
  function categoryBuckets(chars) {
    if (categoryMode === 'rarity') {
      return [5, 4].map(rarity => ({
        key: 'r' + rarity,
        label: '★' + rarity + ' 星',
        color: rarity === 5 ? '#e0a02c' : '#9a6fd8',
        chars: chars.filter(c => c.rarity === rarity)
      })).filter(b => b.chars.length);
    }

    if (categoryMode === 'weapon') {
      return WEAPON_ORDER.map(weapon => ({
        key: 'w' + weapon,
        label: WEAPON_LABEL[weapon],
        icon: WEAPON_ICON_PATH[weapon],
        iconOnDark: WEAPON_ICON_PATH[weapon],
        iconKind: 'weapon',
        color: 'var(--ink-mute)',
        chars: chars.filter(c => c.weapon === weapon)
      })).filter(b => b.chars.length);
    }

    return ELEMENT_ORDER.map(elKey => ({
      key: elKey,
      label: ELEMENT_LABEL[elKey],
      icon: ELEMENT_ICON_PATH[elKey],
      iconOnDark: ELEMENT_ICON_LIGHT_PATH[elKey],
      iconKind: 'element',
      color: elementInkColor(elKey),
      chars: chars.filter(c => c.element === elKey)
    })).filter(b => b.chars.length);
  }

  function renderCategorySwitch(animate = false) {
    const box = ctx.els.categorySwitch;
    if (!box) return;

    // 首次渲染创建按钮与滑动指示器, 之后只更新选中态, 让滑块可以平滑移动
    if (!box.querySelector('.view-btn')) {
      box.innerHTML = '<span class="view-indicator" aria-hidden="true"></span>';
      CATEGORY_MODES.forEach(mode => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'view-btn';
        btn.dataset.category = mode.id;
        btn.textContent = mode.label;
        box.appendChild(btn);
      });
    }
    box.querySelectorAll('.view-btn').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.category === categoryMode);
    });
    updateViewIndicator(animate);
  }

  // 滑动指示器: 读取当前选中按钮的位置与宽度, 用 transform 平滑滑动
  let viewIndicatorReady = false;
  function updateViewIndicator(animate) {
    const box = ctx.els.categorySwitch;
    const indicator = box && box.querySelector('.view-indicator');
    if (!indicator) return;
    const btn = box.querySelector('.view-btn.on') || box.querySelector('.view-btn');
    if (!btn) return;

    const width = btn.offsetWidth;
    const x = btn.offsetLeft;
    if (!width) {
      // 页面未显示时量不到宽度, 下一帧再试
      requestAnimationFrame(() => updateViewIndicator(false));
      return;
    }

    const useAnim = animate && viewIndicatorReady;
    indicator.style.transition = useAnim ? '' : 'none';
    indicator.style.setProperty('--view-x', x + 'px');
    indicator.style.setProperty('--view-w', width + 'px');
    if (!useAnim) {
      void indicator.offsetWidth;   // 首帧直接定位, 不播放滑动
      indicator.style.transition = '';
    }
    viewIndicatorReady = true;
  }

  function toggleCategory(key, groupEl) {
    const isOpen = expandedCategories.has(key);
    if (isOpen) expandedCategories.delete(key);
    else expandedCategories.add(key);
    saveView();
    // 只切换当前分组, 不重建整份列表; 展开动画由 CSS 完成
    const el = groupEl || (ctx.els.charList &&
      ctx.els.charList.querySelector(`.char-group[data-key="${key}"]`));
    if (el) el.classList.toggle('open', !isOpen);
  }

  function clearFilters() {
    const els = ctx.els;
    els.filters = { role: '', weapon: '', rarity: '' };
    if (els.filterBar) {
      els.filterBar.querySelectorAll('.filter-btn').forEach(b => {
        b.classList.toggle('active', !b.dataset.value);
      });
    }
    resetSearch();
    updateFilterBadge();
    renderCharList();
  }

  /* ---------- 搜索 ---------- */

  function applySearch(value) {
    searchKeyword = String(value || '');
    if (ctx.els.charSearchClear) {
      ctx.els.charSearchClear.classList.toggle('on', !!searchKeyword.trim());
    }
    renderCharList();
  }

  function resetSearch() {
    searchKeyword = '';
    if (ctx.els.charSearch) ctx.els.charSearch.value = '';
    if (ctx.els.charSearchClear) ctx.els.charSearchClear.classList.remove('on');
  }

  function filterCount() {
    const f = ctx.els.filters || {};
    return (f.role ? 1 : 0) + (f.weapon ? 1 : 0) + (f.rarity ? 1 : 0);
  }

  function updateFilterBadge() {
    const badge = ctx.els.filterCount;
    if (!badge) return;
    const n = filterCount();
    badge.textContent = n ? String(n) : '';
    badge.classList.toggle('on', n > 0);
  }

  function renderCharList() {
    const els = ctx.els;
    if (avatarObserver) {
      avatarObserver.disconnect();
      avatarObserver = null;
    }
    els.charList.innerHTML = '';

    const f = els.filters || { role: '', weapon: '', rarity: '' };
    const keyword = searchKeyword.trim().toLowerCase();
    const hasFilter = !!(f.role || f.weapon || f.rarity || keyword);
    const selectedTeam = team();

    const source = CHARACTERS.slice();

    // 先过滤（含名字搜索），再按当前分类维度分桶
    const filtered = hasFilter ? source.filter(c => {
      if (keyword) {
        const names = Array.isArray(c.search_names) && c.search_names.length
          ? c.search_names
          : [c.name, c.id];
        if (!names.some(name => String(name).toLowerCase().includes(keyword))) return false;
      }
      if (f.role && !(c.roles || []).includes(f.role)) return false;
      if (f.weapon && c.weapon !== f.weapon) return false;
      if (f.rarity && String(c.rarity) !== f.rarity) return false;
      return true;
    }) : source;

    const buckets = categoryBuckets(filtered);
    if (!buckets.length) {
      if (keyword) {
        // 搜索词来自用户输入，用 textContent 拼装，避免注入
        const box = document.createElement('div');
        box.className = 'empty';
        box.style.padding = '20px';
        box.textContent = `没有找到「${searchKeyword.trim()}」`;
        box.appendChild(document.createElement('br'));
        const btn = document.createElement('button');
        btn.className = 'link-btn';
        btn.type = 'button';
        btn.dataset.action = 'clear-filter';
        btn.textContent = '清除搜索';
        box.appendChild(btn);
        els.charList.appendChild(box);
        return;
      }
      els.charList.innerHTML = hasFilter
        ? '<div class="empty" style="padding:20px">当前筛选条件没有匹配角色<br><button class="link-btn" type="button" data-action="clear-filter">清除筛选</button></div>'
        : '<div class="empty" style="padding:20px">没有可显示的角色</div>';
      return;
    }

    buckets.forEach(bucket => {
      // 有筛选时全部展开，否则按记忆的折叠状态
      const open = hasFilter || expandedCategories.has(bucket.key);

      const wrap = document.createElement('div');
      wrap.className = 'char-group' + (open ? ' open' : '');
      wrap.dataset.key = bucket.key;

      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'char-group-head';
      head.innerHTML = `
        <span class="cg-arrow">▸</span>
        ${bucket.icon
          ? `<span class="cg-icon cg-icon-${bucket.iconKind || 'element'}" style="--cg-color:${bucket.color}">
               <img class="cg-img-on-light" src="${bucket.icon}" alt="" draggable="false">
               <img class="cg-img-on-dark" src="${bucket.iconOnDark || bucket.icon}" alt="" draggable="false">
             </span>`
          : `<span class="cg-dot" style="background:${bucket.color}"></span>`}
        <span class="cg-name">${bucket.label}</span>
        <span class="cg-count">${bucket.chars.length}</span>`;
      head.addEventListener('click', () => toggleCategory(bucket.key, wrap));
      wrap.appendChild(head);

      const body = document.createElement('div');
      body.className = 'char-group-body';
      // 内层承载真实内容, 外层只做 0fr → 1fr 的展开动画
      const inner = document.createElement('div');
      inner.className = 'char-group-inner';
      body.appendChild(inner);

      bucket.chars.forEach(char => {
        const selected = selectedTeam.includes(char.id);
        const row = document.createElement('div');
        row.className = 'char-item' + (selected ? ' selected' : '');
        row.addEventListener('click', () => openCharDetail(char.id));

        // 支持把头像直接拖到排轴区上方的队伍槽位
        row.draggable = true;
        row.title = '拖拽头像到上方队伍槽位，或点击查看详情';
        row.addEventListener('dragstart', e => {
          e.dataTransfer.effectAllowed = 'copy';
          e.dataTransfer.setData('text/plain', JSON.stringify({ source: 'char', charId: char.id }));
        });

        // Tooltip
        row.addEventListener('mouseenter', (e) => showTooltip(e, char));
        row.addEventListener('mousemove', (e) => moveTooltip(e));
        row.addEventListener('mouseleave', () => hideTooltip());

        const c = ELEMENT_COLOR[char.element];
        row.innerHTML = buildCharItemHTML(char, c, selected);
        row.querySelectorAll('img').forEach(img => { img.draggable = false; });
        observeAvatar(row);

        // 独立的加入/移出队伍按钮
        const toggleBtn = row.querySelector('.char-toggle');
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          hideTooltip();
          toggleChar(char.id);
        });

        inner.appendChild(row);
      });

      wrap.appendChild(body);
      els.charList.appendChild(wrap);
    });
  }
  /* 头像懒加载: 接近视口才设置 src, 减少离屏头像解码 */
  function observeAvatar(row) {
    const img = row.querySelector('img[data-src]');
    if (!img) return;

    if (typeof IntersectionObserver !== 'function') {
      img.src = img.dataset.src;
      img.removeAttribute('data-src');
      return;
    }

    if (!avatarObserver) {
      avatarObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          const image = entry.target.querySelector('img[data-src]');
          if (image) {
            image.src = image.dataset.src;
            image.removeAttribute('data-src');
          }
          avatarObserver.unobserve(entry.target);
        });
      }, { rootMargin: '200px' });
    }
    avatarObserver.observe(row);
  }

  /* P1-1: 头像 + 首字 fallback */
  function buildCharItemHTML(char, color, selected) {
    const imgSrc = `assets/avatars/${char.id}.png`;
    const initial = char.name[0];
    // 用 data-img-fallback 做兜底, 图片不存在就隐藏 img
    return `
      <div class="char-avatar" style="background:${color}">
        <img data-src="${imgSrc}" loading="lazy" decoding="async" data-img-fallback="hide">
        <span>${initial}</span>
      </div>
      <div class="char-info">
        <div class="char-name">${char.name}</div>
        <div class="char-meta">${WEAPON_LABEL[char.weapon] || char.weapon}</div>
      </div>
      <span class="char-rarity r${char.rarity}" title="${char.rarity} 星"><i class="rarity-star" aria-hidden="true"></i>${char.rarity}</span>
      <button class="char-toggle${selected ? ' on' : ''}" title="${selected ? '移出队伍' : '加入队伍'}">${selected ? '✓' : '＋'}</button>
    `;
  }

  /* ---------- 队伍 ---------- */

  function toggleChar(charId) {
    const list = team();
    const idx = list.indexOf(charId);

    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      if (list.length >= 3) {
        AppShell.alertDialog('鸣潮最多3人队伍,请先移除一个');
        return;
      }
      list.push(charId);
    }

    ctx.setTeam(list);
    ctx.onTeamChanged();
  }

  /* ---------- 角色详情弹窗（已拆分到 app-char-detail.js） ---------- */

  function openCharDetail(charId) {
    hideTooltip();
    return AppCharDetail.open(charId);
  }

  /* ---------- 队伍机制概览（委托 app-roster-mechanics.js） ---------- */

  function refreshChainStatus() {
    AppRosterMechanics.render();
  }

  /* ---------- Tooltip ---------- */

  function showTooltip(e, char) {
    const t = ctx.els.tooltip;
    const color = ELEMENT_COLOR[char.element];
    const imgSrc = `assets/avatars/${char.id}.png`;
    const tags = (char.systemTags && char.systemTags.length) ? char.systemTags : (char.marks || []);
    const tagChips = tags.map(tag => `<span class="tt-chip marks">${tag}</span>`).join('');

    t.style.setProperty('--tt-color', color);
    t.innerHTML = `
      <div class="tt-header">
        <div class="tt-avatar" style="background:${color};border-color:${color}88">
          <img src="${imgSrc}" loading="lazy" decoding="async" data-img-fallback="hide">
          <span>${char.name[0]}</span>
        </div>
        <div class="tt-head">
          <div class="tt-title">${char.name}<span class="tt-rarity r${char.rarity}" title="${char.rarity} 星"><i class="rarity-star" aria-hidden="true"></i>${char.rarity}</span></div>
          <div class="tt-sub">
            <span style="color:${elementInkColor(char.element)}">${ELEMENT_LABEL[char.element]}</span>
            <span class="tt-sep">·</span>${WEAPON_LABEL[char.weapon] || char.weapon}
            <span class="tt-sep">·</span><span class="tt-role">${char.role_label}</span>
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
          <div class="tt-notes">${char.notes.map((n, i) => `<div class="${i === 0 ? 'is-lead' : ''}">${n}</div>`).join('')}</div>
        </div>` : ''}
    `;

    t.classList.add('on');
    positionTooltip(e);
  }

  function moveTooltip(e) { positionTooltip(e); }

  function positionTooltip(e) {
    const t = ctx.els.tooltip;
    const pad = 14;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    const w = t.offsetWidth;
    const h = t.offsetHeight;
    if (x + w > window.innerWidth - 8)  x = e.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = e.clientY - h - pad;
    if (x < 8) x = 8;
    if (y < 8) y = 8;
    t.style.left = x + 'px';
    t.style.top  = y + 'px';
  }

  function hideTooltip() {
    if (ctx.els.tooltip) ctx.els.tooltip.classList.remove('on');
  }

  /* ---------- 配队推荐 ---------- */

  // 弹窗实现已拆分到 app-recommend-ui.js
  function openRecommendModal(slotIndex) {
    return AppRecommendUI.open(slotIndex);
  }

  /* ---------- 一键生成推荐轴（同时填充启动轴 + 循环轴，总时长 ≤ 30s） ---------- */

  async function generateRotation() {
    const selected = team();
    if (!selected.length) {
      AppShell.alertDialog('先在左侧选择至少一个角色');
      return;
    }
    if (Timeline.getStartupSteps().length > 0 || Timeline.getLoopSteps().length > 0) {
      const ok = await AppShell.confirmDialog('轴已有内容,生成推荐轴会覆盖启动轴和循环轴,继续吗?', {
        title: '生成推荐轴',
        okText: '覆盖生成'
      });
      if (!ok) return;
    }

    const result = Recommend.generateRotation(selected);
    if (!result ||
        (!result.startupSteps.length && !result.loopSteps.length)) {
      AppShell.alertDialog('生成失败: 队伍数据不足');
      return;
    }

    Timeline.setSegmentSteps('startup', result.startupSteps);
    Timeline.setSegmentSteps('loop', result.loopSteps);
    Timeline.setActive('loop');
    ctx.applyAxisSettings(null);

    let total = 0;
    try {
      total = Simulator.simulate(result.startupSteps.concat(result.loopSteps), selected).totalTime || 0;
    } catch (e) { /* 忽略模拟失败 */ }
    ctx.toast(`已生成推荐轴: 启动 ${result.startupSteps.length} 步 ×1 · 循环 ${result.loopSteps.length} 步 ↻ · 总时长 ${total.toFixed(1)}s`);
    ctx.els.timelineContainer.scrollLeft = 0;
  }

  /* ---------- 事件 ---------- */

  // 切换筛选 / 分类后给列表一次轻量入场动画（只触发一次, 结束即移除 class）
  function animateListSwap() {
    const list = ctx.els.charList;
    if (!list) return;
    if (typeof AppShell !== 'undefined' && AppShell.restartAnimation) {
      AppShell.restartAnimation(list, 'anim-swap', 380);
    }
  }

  function bindEvents() {
    const els = ctx.els;

    // 过滤栏
    els.filterBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-btn');
      if (!btn) return;
      const filterKey = btn.dataset.filter;
      const filterVal = btn.dataset.value;
      els.filters[filterKey] = filterVal;
      els.filterBar.querySelectorAll(`[data-filter="${filterKey}"]`).forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      updateFilterBadge();
      renderCharList();
      animateListSwap();
    });

    // 分类方式：属性 / 星级 / 武器
    if (els.categorySwitch) {
      els.categorySwitch.addEventListener('click', (e) => {
        const btn = e.target.closest('.view-btn');
        if (!btn) return;
        const next = btn.dataset.category;
        if (!next || next === categoryMode) return;
        categoryMode = next;
        expandedCategories.clear();
        saveView();
        renderCategorySwitch(true);
        renderCharList();
        animateListSwap();
      });
    }

    // 空状态里的「清除筛选 / 清除搜索」
    els.charList.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="clear-filter"]')) clearFilters();
    });

    // 角色名搜索
    if (els.charSearch) {
      els.charSearch.addEventListener('input', () => applySearch(els.charSearch.value));
      els.charSearch.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        resetSearch();
        renderCharList();
      });
    }
    if (els.charSearchClear) {
      els.charSearchClear.addEventListener('click', () => {
        resetSearch();
        renderCharList();
        if (els.charSearch) els.charSearch.focus();
      });
    }

    // 筛选栏折叠
    if (els.filterToggle && els.filterBar) {
      const syncFilterA11y = () => {
        const collapsed = els.filterBar.classList.contains('collapsed');
        els.filterToggle.classList.toggle('on', !collapsed);
        els.filterToggle.setAttribute('aria-expanded', String(!collapsed));
        // 收起时移出焦点顺序, 避免 Tab 落到不可见按钮
        els.filterBar.inert = collapsed;
      };
      syncFilterA11y();
      els.filterToggle.addEventListener('click', () => {
        els.filterBar.classList.toggle('collapsed');
        syncFilterA11y();
      });
    }

    // 角色详情弹窗 / 配队推荐弹窗的关闭绑定已拆分到各自模块
    // （AppCharDetail.bindEvents / AppRecommendUI.bindEvents）

    // Tooltip 全局关闭
    document.addEventListener('click', () => hideTooltip());
    window.addEventListener('scroll', () => hideTooltip(), true);
    // 窗口尺寸变化后重新对齐分类滑块
    window.addEventListener('resize', () => updateViewIndicator(false));

    // 一键生成（弹窗入口在 AppRecommendUI）
    els.btnGenerate.addEventListener('click', generateRotation);

    // 切人 / 注释入口（技能面板）的绑定在 AppSkillsPanel.bindEvents
  }

  return {
    init,
    bindEvents,
    renderCategorySwitch,
    renderCharList,
    refreshChainStatus,
    openCharDetail,
    openRecommendModal,
    generateRotation,
    toggleChar
  };
})();

