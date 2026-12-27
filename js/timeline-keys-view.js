/* E1 · 按键谱视图。只绘制当前段的出场组，卡片行为复用渲染层 createCard。
 * 长轴（≥80 步）仅挂载视口附近的组合步骤卡，保留全部逻辑组与滚动高度；
 * 所有索引、搜索、警告、多选、键盘焦点、编辑条与跟练定位共享同一数据模型。
 */
const TimelineKeysView = (function () {
  'use strict';

  // 视图切换缓存：数据、队伍、语言、键位、搜索均未变时复用按键谱 DOM，避免长轴反复重建
  let builtSig = '';
  const stashCache = { sig: '', frag: null, scrollTop: 0 };
  const STASH_TTL = 4000;
  let stashTimer = 0;
  let avatarObserver = null;
  const VIRTUAL_MIN = 80;
  // 同步滚动时上下各预挂约一组，避免额外常驻多行卡片。
  const WINDOW_MARGIN = 90;
  let viewCtx = null;
  // 注释本身可以包含警告符号。保留装饰前的提示，卡片离开虚拟窗口后可随节点回收。
  const baseTips = new WeakMap();
  let scrollContainer = null;
  let resizeObs = null;

  function clearStashTimer() {
    if (stashTimer) clearTimeout(stashTimer);
    stashTimer = 0;
  }

  function disconnectAvatars() {
    if (avatarObserver) {
      avatarObserver.disconnect();
      avatarObserver = null;
    }
  }

  function loadFace(img) {
    if (img && img.dataset.src) img.src = img.dataset.src;
  }

  function ensureAvatarObserver(container) {
    if (avatarObserver) return avatarObserver;
    if (typeof IntersectionObserver !== 'function') return null;
    avatarObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        loadFace(entry.target);
        avatarObserver.unobserve(entry.target);
      });
    }, { root: container, rootMargin: '240px 0px' });
    return avatarObserver;
  }

  // 只解码可视区附近的出场组头像；离屏组保留首字占位，滚动接近后再加载
  function observeAvatars(container) {
    disconnectAvatars();
    const imgs = Array.from(container.querySelectorAll('.keys-face[data-src]'));
    if (!imgs.length) return;
    if (typeof IntersectionObserver !== 'function') {
      imgs.forEach(loadFace);
      return;
    }
    const observer = ensureAvatarObserver(container);
    imgs.forEach(img => observer.observe(img));
  }

  function observeGroupFaces(container, rail) {
    const imgs = Array.from(rail.querySelectorAll('.keys-face[data-src]'));
    if (!imgs.length) return;
    if (typeof IntersectionObserver !== 'function') {
      imgs.forEach(loadFace);
      return;
    }
    const observer = ensureAvatarObserver(container);
    if (observer) imgs.forEach(img => observer.observe(img));
  }

  function releaseFaces(container) {
    container.querySelectorAll('.keys-face[src]').forEach(img => img.removeAttribute('src'));
  }

  function stepSigPart(step, ignoreDuration) {
    if (!ignoreDuration || !step || typeof step !== 'object') return step;
    const copy = Object.assign({}, step);
    delete copy.duration;
    if (copy.params && typeof copy.params === 'object') {
      copy.params = Object.assign({}, copy.params);
      delete copy.params.duration;
    }
    return copy;
  }

  function signature(state, ignoreDuration) {
    const team = typeof App !== 'undefined' ? App.getTeam() : [];
    const ids = new Set(team);
    state.segments.startup.concat(state.segments.loop).forEach(st => {
      const id = st && st.type === 'switch' ? st.to : st && st.charId;
      if (typeof id === 'string' && id) ids.add(id);
    });
    const chars = Array.from(ids).map(id => {
      const c = typeof getChar === 'function' ? getChar(id) : null;
      return c ? [c.id, c.name, c.resonanceCdKnown, c.ultimateCdKnown,
        c.skills && c.skills.resonance && c.skills.resonance.cd,
        c.skills && c.skills.ultimate && c.skills.ultimate.cd] : id;
    });
    const lang = typeof I18n !== 'undefined' ? I18n.getLang() : 'zh';
    const query = document.getElementById('ae-step-search')?.value.trim() || '';
    const keyVer = typeof AppSettingsInput !== 'undefined' && AppSettingsInput.getKeymapVersion
      ? AppSettingsInput.getKeymapVersion() : 0;
    const startup = ignoreDuration ? state.segments.startup.map(st => stepSigPart(st, true)) : state.segments.startup;
    const loop = ignoreDuration ? state.segments.loop.map(st => stepSigPart(st, true)) : state.segments.loop;
    return JSON.stringify([state.active, startup, loop,
      team, chars, typeof CHARACTERS !== 'undefined' ? CHARACTERS.length : 0, lang, query, keyVer]);
  }

  function detachWindow() {
    if (scrollContainer) scrollContainer.removeEventListener('scroll', onWindowScroll);
    scrollContainer = null;
    if (resizeObs) {
      resizeObs.disconnect();
      resizeObs = null;
    }
  }

  function onWindowScroll() {
    if (!viewCtx || !viewCtx.virtual) return;
    // 同步刷新可见窗口：不依赖 rAF，窗口被遮挡/后台节流时滚动仍不会出现空白组
    refreshWindow();
  }

  function attachWindow(container) {
    detachWindow();
    if (!viewCtx || !viewCtx.virtual) return;
    scrollContainer = container;
    container.addEventListener('scroll', onWindowScroll, { passive: true });
    if (typeof ResizeObserver !== 'function') return;
    resizeObs = new ResizeObserver(() => {
      if (!viewCtx || !viewCtx.virtual) return;
      // 保留已测组高作为 minHeight：宽度变化时避免卸载组高度塌陷改写滚动总高
      refreshWindow(true);
    });
    resizeObs.observe(container);
  }

  function setBoardStats(ctx) {
    ctx.board.dataset.total = String(ctx.model.totalSteps);
    ctx.board.dataset.groups = String(ctx.groups.length);
    ctx.board.dataset.virtual = ctx.virtual ? '1' : '0';
    ctx.board.dataset.mounted = String(ctx.mounted.size);
  }

  // 快速路径（仅时长变化）不重建按键谱 DOM，单独维护已挂载卡片的警告标记
  function stripCardWarnings(card) {
    card.classList.remove('has-warning');
    delete card.dataset.warningCount;
    card.querySelectorAll('.step-warn-badge').forEach(node => node.remove());
    const base = baseTips.get(card) || '';
    card.dataset.tip = base;
    card.setAttribute('aria-label', base);
    if (card.hasAttribute('title')) card.title = base;
  }

  function applyCardWarnings(card, list) {
    if (card.classList.contains('has-warning')) stripCardWarnings(card);
    if (Array.isArray(list) && list.length && typeof StepWarnings !== 'undefined') {
      StepWarnings.markStep(card, list);
    }
  }

  function mountGroup(ctx, gi) {
    const section = ctx.sections[gi];
    const group = ctx.groups[gi];
    if (!section || !group || section.dataset.mounted === '1') return;
    // 占位高度只在离屏时有效。窄窗换行后再放宽，不能把旧的多行高度留在组上。
    section.style.removeProperty('min-height');
    let flow = section.querySelector('.keys-flow');
    if (!flow) {
      const rail = buildRail(group);
      flow = node('div', 'keys-flow');
      section.append(rail, flow);
      observeGroupFaces(ctx.container, rail);
    } else {
      flow.replaceChildren();
    }
    group.steps.forEach(entry => {
      const card = ctx.tools.createCard(entry.index, el => decorate(el, entry));
      if (ctx.warnByStep) applyCardWarnings(card, ctx.warnByStep[ctx.segment + ':' + entry.index]);
      if (entry.index === ctx.cursor) card.classList.add('current');
      flow.append(card);
      ctx.mounted.set(entry.index, card);
    });
    section.dataset.mounted = '1';
    section.classList.toggle('current', group.steps.some(entry => entry.index === ctx.cursor));
  }

  function unmountGroup(ctx, gi) {
    const section = ctx.sections[gi];
    const group = ctx.groups[gi];
    if (!section || !group || section.dataset.mounted !== '1') return;
    const height = section.offsetHeight;
    if (height > 0) section.style.minHeight = height + 'px';
    if (avatarObserver) section.querySelectorAll('.keys-face').forEach(img => avatarObserver.unobserve(img));
    section.replaceChildren();
    group.steps.forEach(entry => ctx.mounted.delete(entry.index));
    section.dataset.mounted = '0';
    section.classList.remove('current');
  }

  function refreshWindow(force) {
    const ctx = viewCtx;
    if (!ctx || !ctx.virtual) return;
    const box = ctx.container;
    if (!box || !box.isConnected) return;
    const rect = box.getBoundingClientRect();
    if (!rect.height && !force) return;
    const top = rect.top - WINDOW_MARGIN;
    const bottom = rect.bottom + WINDOW_MARGIN;
    let first = -1;
    let last = -1;
    ctx.sections.forEach((section, i) => {
      const r = section.getBoundingClientRect();
      if (r.bottom >= top && r.top <= bottom) {
        if (first < 0) first = i;
        last = i;
      }
    });
    if (first < 0) {
      let best = 0;
      let bestDist = Infinity;
      ctx.sections.forEach((section, i) => {
        const r = section.getBoundingClientRect();
        const d = r.top > rect.bottom ? r.top - rect.bottom : rect.top - r.bottom;
        if (d < bestDist) { bestDist = d; best = i; }
      });
      first = last = best;
    }
    for (let i = 0; i < ctx.sections.length; i += 1) {
      if (i >= first && i <= last) mountGroup(ctx, i);
      else unmountGroup(ctx, i);
    }
    setBoardStats(ctx);
  }

  function paintCurrent(ctx, index) {
    const activeGroup = index >= 0 ? ctx.stepGroup.get(index) : undefined;
    ctx.mounted.forEach((card, stepIndex) => card.classList.toggle('current', stepIndex === index));
    ctx.sections.forEach((section, i) => section.classList.toggle('current', i === activeGroup));
  }

  function stash(container, sig) {
    disconnectAvatars();
    detachWindow();
    if (builtSig !== sig) {
      clearStashTimer();
      stashCache.sig = '';
      stashCache.frag = null;
      stashCache.scrollTop = 0;
      viewCtx = null;
      return;
    }
    // 隐藏期间释放头像资源；长期停留在其他视图时回收整份缓存 DOM（短时间切回仍复用）
    stashCache.scrollTop = container.scrollTop;
    releaseFaces(container);
    const frag = document.createDocumentFragment();
    while (container.firstChild) frag.appendChild(container.firstChild);
    stashCache.sig = sig;
    stashCache.frag = frag;
    clearStashTimer();
    stashTimer = setTimeout(() => {
      stashTimer = 0;
      stashCache.sig = '';
      stashCache.frag = null;
      stashCache.scrollTop = 0;
      builtSig = '';
      viewCtx = null;
    }, STASH_TTL);
  }

  // 仅时长 / 选择变化时原地更新摘要、警告与选中态，不重建按键谱 DOM（卡片不显示耗时）
  function refreshDurationOnly(container, state, sig) {
    const ctx = viewCtx;
    if (!ctx || ctx.container !== container || ctx.documentId !== state.documentId) return false;
    const board = container.querySelector(':scope > .keys-board');
    if (!board || ctx.board !== board) return false;
    if (ctx.baseSig !== signature(state, true)) return false;
    if (typeof StepWarnings === 'undefined' || typeof TimelineSummary === 'undefined') return false;
    const team = typeof App !== 'undefined' && App.getTeam ? App.getTeam() : [];
    const sim = StepWarnings.analyzeCurrent(team);
    const summary = container.querySelector('.tl-summary');
    if (!summary || !TimelineSummary.refresh(summary, sim, state.segments)) return false;
    const warnByStep = sim.byStep || {};
    ctx.warnByStep = warnByStep;
    ctx.mounted.forEach((card, index) => {
      const list = warnByStep[state.active + ':' + index];
      if (card.classList.contains('has-warning') || (Array.isArray(list) && list.length)) {
        applyCardWarnings(card, list);
      }
    });
    container.querySelectorAll('.tl-step').forEach(el => {
      el.classList.toggle('selected',
        state.selection.has(el.dataset.segment + ':' + el.dataset.index));
    });
    ctx.cursor = Timeline.cursorIndex(state.active);
    builtSig = sig;
    syncCursor(container, ctx.cursor);
    return true;
  }

  function prepare(container, state) {
    const keys = state.viewMode === 'keys' && container.id === 'timeline-container';
    const hasBoard = !!container.querySelector(':scope > .keys-board');
    if (!keys && !hasBoard) return false;
    const sig = signature(state);
    if (keys && hasBoard && refreshDurationOnly(container, state, sig)) return true;
    if (hasBoard) stash(container, sig);
    if (!keys || !stashCache.frag || stashCache.sig !== sig || !viewCtx) return false;
    clearStashTimer();
    const savedTop = stashCache.scrollTop;
    container.innerHTML = '';
    container.classList.remove('show-lanes');
    container.classList.add('show-keys');
    container.appendChild(stashCache.frag);
    stashCache.frag = null;
    stashCache.scrollTop = 0;
    builtSig = sig;
    container.scrollLeft = 0;
    container.scrollTop = savedTop;
    container.querySelectorAll('.tl-step').forEach(el => {
      el.classList.toggle('selected',
        state.selection.has(el.dataset.segment + ':' + el.dataset.index));
    });
    viewCtx.cursor = Timeline.cursorIndex(state.active);
    viewCtx.documentId = state.documentId;
    viewCtx.baseSig = signature(state, true);
    observeAvatars(container);
    if (viewCtx.virtual) {
      refreshWindow(true);
      attachWindow(container);
    }
    syncCursor(container, viewCtx.cursor);
    return true;
  }

  function node(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function t(text, params) {
    return typeof I18n !== 'undefined' ? I18n.t(text, params) : text;
  }

  function colorOf(charId) {
    const char = charId && typeof getChar === 'function' ? getChar(charId) : null;
    if (char && typeof ELEMENT_COLOR !== 'undefined') {
      return ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral || '#6b7280';
    }
    return '#6b7280';
  }

  function avatar(group) {
    const box = node('span', 'keys-avatar');
    const char = group.charId && typeof getChar === 'function' ? getChar(group.charId) : null;
    box.textContent = char ? (char.name || char.id || '?')[0] : (group.isNote ? '注' : '?');
    if (!char) return box;
    const img = document.createElement('img');
    img.className = 'keys-face';
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.dataset.imgFallback = 'remove';
    img.dataset.src = getAvatarPath(char.id);
    box.append(img);
    return box;
  }

  function buildRail(group) {
    const rail = node('div', 'keys-rail');
    rail.append(avatar(group));
    const nameEl = node('span', 'keys-name', group.name);
    nameEl.dataset.tip = group.name;
    if (group.slot > 0) nameEl.dataset.slot = String(group.slot);
    rail.append(nameEl);
    const count = group.steps.length;
    rail.append(node('small', 'keys-meta', count === 1 ? t('1 步') : t('{n} 步', { n: count })));
    if (group.missing) rail.append(node('em', 'keys-tag warn', t('缺数据')));
    else if (!group.isNote && group.charId && !group.inTeam) rail.append(node('em', 'keys-tag', t('队外')));
    else if (!group.isNote && !group.charId) rail.append(node('em', 'keys-tag warn', t('未指定')));
    return rail;
  }

  function decorate(el, entry) {
    el.classList.add('keys-step');
    el.classList.add(entry.isSwitch ? 'keys-switch' : entry.isNote ? 'keys-note' : 'keys-skill');
    if (entry.heavy) el.classList.add('keys-heavy');
    if (entry.compact) el.classList.add('keys-compact');
    if (entry.missing) el.classList.add('keys-missing-step');
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.dataset.charId = entry.charId || '';
    el.dataset.key = entry.keyLabel || '';
    el.dataset.label = entry.label;
    if (entry.heavy) el.dataset.hold = String(entry.holdMs || 0);

    const stepNo = t('第 {n} 步', { n: entry.index + 1 });
    if (entry.isNote) {
      el.innerHTML = `<span class="keys-note-tag">${esc(t('注释'))}</span>` +
        `<span class="keys-note-text">${esc(entry.label)}</span>`;
    } else {
      const caps = entry.keys.length
        ? entry.keys.map(key => `<kbd class="keys-keycap">${esc(key)}</kbd>`)
          .join(`<i class="keys-or">${esc(t('或'))}</i>`)
        : '<kbd class="keys-keycap keys-keycap-empty">—</kbd>';
      const keyHtml = entry.keys.length > 1 ? `<span class="keys-keycaps">${caps}</span>` : caps;
      el.innerHTML = keyHtml +
        `<span class="keys-action">${esc(t(entry.label))}</span>` +
        (entry.heavy ? `<span class="keys-flag">${esc(t('长按'))}</span>` : '');
    }
    const hold = entry.heavy && entry.holdMs ? ` · ${t('长按 {ms}ms', { ms: entry.holdMs })}` : '';
    const keys = entry.isNote ? '' : ' · ' + (entry.keys.length ? entry.keys.join(' / ') : t('无按键'));
    const full = `${entry.fullLabel}${keys} · ${stepNo}${hold}`;
    baseTips.set(el, full);
    el.dataset.tip = full;
    el.setAttribute('aria-label', full);
  }

  function render(container, state, tools) {
    clearStashTimer();
    disconnectAvatars();
    detachWindow();
    viewCtx = null;
    stashCache.sig = '';
    stashCache.frag = null;
    stashCache.scrollTop = 0;
    builtSig = signature(state);
    const segment = state.active;
    const list = segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
    const team = typeof App !== 'undefined' ? App.getTeam() : [];
    const model = TimelineKeys.project(segment, list, team);
    const cursor = Timeline.cursorIndex(segment);
    const board = node('div', 'keys-board');
    board.dataset.segment = segment;
    if (!model.groups.length) {
      board.dataset.total = '0';
      board.dataset.groups = '0';
      board.dataset.virtual = '0';
      board.dataset.mounted = '0';
      board.append(node('div', 'keys-empty', t('当前段还没有步骤，从下方技能栏添加')));
      container.append(board);
      container.scrollLeft = 0;
      return;
    }

    const searching = !!(typeof document !== 'undefined' &&
      document.getElementById('ae-step-search')?.value.trim());
    const maxGroupSteps = model.groups.reduce((max, group) => Math.max(max, group.steps.length), 0);
    // 单一超长组（如 198 条连续注释）保持完整挂载，避免组内换行高度无法准确虚拟化
    const virtual = model.totalSteps >= VIRTUAL_MIN && maxGroupSteps <= 40 && !searching;
    board.dataset.virtual = virtual ? '1' : '0';
    const sections = [];
    const stepGroup = new Map();
    model.groups.forEach(group => {
      const section = node('section', 'keys-group');
      section.dataset.groupIndex = String(group.index);
      section.dataset.charId = group.charId || '';
      section.dataset.missing = group.missing ? '1' : '0';
      section.dataset.mounted = '0';
      section.classList.toggle('keys-missing', group.missing);
      section.style.setProperty('--keys-color', colorOf(group.charId));
      section.append(buildRail(group), node('div', 'keys-flow'));
      board.append(section);
      sections.push(section);
      group.steps.forEach(entry => stepGroup.set(entry.index, group.index));
    });

    const ctx = {
      container, state, tools, model, board, groups: model.groups, segment,
      sections, stepGroup, cursor, virtual, mounted: new Map(),
      documentId: state.documentId, baseSig: signature(state, true), warnByStep: null
    };
    viewCtx = ctx;
    container.append(board);
    container.scrollLeft = 0;
    container.scrollTop = 0;
    if (virtual) {
      // 离屏组只保留等高空壳：进入窗口时再创建侧栏与卡片，减少长轴常驻布局与绘制
      const heights = sections.map(section => section.offsetHeight);
      sections.forEach((section, i) => {
        if (heights[i] > 0) section.style.minHeight = heights[i] + 'px';
        section.replaceChildren();
      });
      setBoardStats(ctx);
      refreshWindow(true);
      attachWindow(container);
    } else {
      model.groups.forEach((_, i) => mountGroup(ctx, i));
      setBoardStats(ctx);
    }
    observeAvatars(container);
    if (cursor >= 0) syncCursor(container, cursor);
  }

  // 与分轨 / 搜索 / 警告定位共用游标：只移动 current 标记并滚入视野
  function syncCursor(container, index) {
    const board = container && container.querySelector('.keys-board');
    if (!board) return;
    const ctx = viewCtx && viewCtx.container === container && viewCtx.board === board ? viewCtx : null;
    if (ctx) {
      ctx.cursor = index;
      if (ctx.virtual && index >= 0) {
        const gi = ctx.stepGroup.get(index);
        if (gi != null && ctx.sections[gi] && ctx.sections[gi].dataset.mounted !== '1') {
          mountGroup(ctx, gi);
          setBoardStats(ctx);
        }
      }
      paintCurrent(ctx, index);
    } else {
      const segment = Timeline.getActive();
      let activeGroup = null;
      board.querySelectorAll('.keys-step').forEach(el => {
        const on = el.dataset.segment === segment && Number(el.dataset.index) === index;
        el.classList.toggle('current', on);
        if (on) activeGroup = el.closest('.keys-group');
      });
      board.querySelectorAll('.keys-group').forEach(group => {
        group.classList.toggle('current', group === activeGroup);
      });
    }
    const current = board.querySelector('.keys-step.current');
    if (!current) return;
    const keepVisible = () => {
      const box = container.getBoundingClientRect();
      const rect = current.getBoundingClientRect();
      const top = Math.max(box.top, container.querySelector('.tl-summary')?.getBoundingClientRect().bottom ?? box.top);
      if (rect.top < top + 4) container.scrollTop -= top + 4 - rect.top;
      else if (rect.bottom > box.bottom - 4) container.scrollTop += rect.bottom - box.bottom + 4;
      if (rect.left < box.left + 4) container.scrollLeft -= box.left + 4 - rect.left;
      else if (rect.right > box.right - 4) container.scrollLeft += rect.right - box.right + 4;
    };
    keepVisible();
    if (ctx && ctx.virtual) {
      refreshWindow(true);
      // 邻近组新挂载后高度可能变化，再校准一次确保当前步仍在视口内
      if (current.isConnected) keepVisible();
    }
  }

  return { render, syncCursor, prepare };
})();
