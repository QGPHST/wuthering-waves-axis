/* ============================================================
 * 鸣潮可视化排轴器 · 全屏轴编辑面板
 *
 * 入口: 队伍栏右侧「🎛 编辑轴」按钮
 * 面板:
 *   左侧  = 当前队伍角色, 每个角色下方一行技能图标 (可点击追加 / 可拖入时间轴)
 *   中间  = 时间轴 (启动轴在上、循环轴在下, 复用 Timeline.render 双段渲染)
 *   顶栏  = 队伍列表 / 记录操作 / 更多（保存队伍轴 · 添加注释 · 清空轴）
 *           / 搜索 / 目标轴长 / 关闭
 *   轴内容改动自动写入本地草稿，不再单独放「保存启动轴 / 循环轴」按钮。
 *
 * 拖拽数据与技能面板一致: { source:'skill-card', payload } → Timeline 的插槽直接识别。
 * ============================================================ */

const AppAxisEditor = (function () {
  'use strict';

  let ctx = null;
  let isOpen = false;

  // 目标轴长（秒），默认 30s（鸣潮轴普遍 ≤30s）
  const TARGET_KEY = 'wwaxis_target_length';
  let targetLength = readTargetLength();

  function readTargetLength() {
    try {
      const value = Number(localStorage.getItem(TARGET_KEY));
      if (Number.isFinite(value) && value >= 1 && value <= 120) return value;
    } catch (err) { /* 隐私模式忽略 */ }
    return 30;
  }

  function getTargetLength() { return targetLength; }

  // 左侧栏宽度：拖动 / 记忆 / 钳制统一交给 AppSplitter
  const LEFT_WIDTH = { min: 220, max: 560, def: 312, key: 'wwaxis_ae_left_width' };
  let splitter = null;

  // 摘要节点（从 Timeline 渲染结果里搬到统计模块）
  let summaryNode = null;

  // 轴内搜索关键字（重新渲染后自动恢复高亮）
  let searchKeyword = '';

  const isTyping = (target) =>
    ['INPUT', 'TEXTAREA', 'SELECT'].includes((target && target.tagName) || '');

  function init(bridge) {
    ctx = bridge;
    targetLength = readTargetLength();
    if (ctx.els.aeTargetLength) ctx.els.aeTargetLength.value = targetLength;

    // 工具层（多选条 / 右键菜单 / 缩放平移）
    AppAxisEditorTools.init({
      els: ctx.els,
      isOpen: () => isOpen,
      toast: ctx.toast,
      promptDialog: ctx.promptDialog,
      getTeam: () => ctx.getTeam(),
      refreshTimeline,
      scrollTimelineEnd
    });

    // 轴内容变化时，面板打开状态同步刷新
    Timeline.onChange(() => {
      if (isOpen) refreshTimeline();
    });
  }

  /* ---------- 打开 / 关闭 ---------- */

  function open() {
    if (!ctx.getTeam().length) {
      ctx.toast('先给队伍添加角色，再打开轴编辑面板');
      return;
    }
    isOpen = true;
    ctx.els.aeOverlay.classList.add('on');
    // 面板显示后 clientWidth 才有值，此时再恢复记忆宽度
    if (splitter) splitter.restore();
    renderTeam();
    refreshTimeline();
  }

  function close() {
    AppAxisEditorTools.hideStepMenu();
    closeMore();
    isOpen = false;
    ctx.els.aeOverlay.classList.remove('on');
    // 隐藏面板不保留整份时间轴 / 角色技能 DOM（打开时会重新渲染），释放卡片与图片节点
    [ctx.els.aeTeamChars, ctx.els.aeZoom, ctx.els.aeStats].forEach(el => {
      if (el) el.innerHTML = '';
    });
    summaryNode = null;
    // 关闭面板时结束可能还在进行的分隔条拖动，清掉残留引导线 / 宽度气泡
    if (typeof AppSplitter !== 'undefined') {
      if (AppSplitter.cancelDrags) AppSplitter.cancelDrags();
      else if (AppSplitter.hideGuides) AppSplitter.hideGuides();
    }
  }

  function onKey(e) {
    if (!isOpen) return;

    // 搜索框内 Esc = 清空搜索, 不关闭面板
    if (e.key === 'Escape' && e.target === ctx.els.aeStepSearch) {
      e.preventDefault();
      ctx.els.aeStepSearch.value = '';
      applySearch('');
      return;
    }

    // Delete = 删除所选（焦点在输入框时交给原生行为）
    if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping(e.target)) {
      if (Timeline.getSelection().length) {
        e.preventDefault();
        const removed = Timeline.removeSelected();
        ctx.toast(`已删除所选 ${removed} 步`);
        return;
      }
    }

    if (e.key === 'Escape') {
      if (isMoreOpen()) {
        closeMore();
        e.preventDefault();
        return;
      }
      if (AppAxisEditorTools.isMenuOpen()) {
        AppAxisEditorTools.hideStepMenu();
        e.preventDefault();
        return;
      }
      if (Timeline.getSelection().length) {
        Timeline.clearSelection();
        e.preventDefault();
        return;
      }
      e.preventDefault();
      close();
    }
  }

  /* ---------- 左侧: 队伍角色 + 技能图标 ---------- */

  function renderTeam() {
    const box = ctx.els.aeTeamChars;
    const team = ctx.getTeam();
    box.innerHTML = '';

    team.forEach((charId, index) => {
      const char = getChar(charId);
      if (!char) return;
      const color = ELEMENT_COLOR[char.element] || ELEMENT_COLOR.neutral;
      const ink = elementInkColor(char.element);

      const card = document.createElement('div');
      card.className = 'ae-char';

      card.innerHTML = `
        <div class="ae-char-head">
          <span class="ae-char-slot">${index + 1}</span>
          <img src="${esc(getAvatarPath(charId))}" alt="" loading="lazy" decoding="async" data-img-fallback="remove">
          <span class="ae-char-name" style="color:${ink}">${esc(char.name)}</span>
          <span class="ae-char-role">${esc(ROLE_LABEL[char.role] || '')}</span>
        </div>
      `;

      const grid = document.createElement('div');
      grid.className = 'ae-skill-grid';

      // 切换到该角色: 切人键默认绑定队伍槽位（1 / 2 / 3）
      grid.appendChild(makeChip({
        charId, action: null,
        kind: 'switch',
        label: `切换 ${index + 1}`,
        sub: `切到 ${char.name} · 切人键 ${index + 1}`,
        iconBg: 'var(--accent)',
        payload: { type: 'switch', to: charId }
      }));

      const skills = [
        { action: 'resonance', label: '共鸣 E', sub: getSkillCdLabel(char.skills.resonance) },
        { action: 'echo',       label: '声骸 Q', sub: '声骸技能' },
        { action: 'assist',     label: '协奏',   sub: getSkillCdLabel(char.skills.assist) },
        { action: 'ultimate',   label: '解放 R', sub: getSkillCdLabel(char.skills.ultimate) },
        { action: 'normal',     label: '普攻',   sub: '普通攻击' },
        { action: 'heavy',      label: '重击',   sub: '蓄力重击' },
        { action: 'dodge',      label: '闪避',   sub: 'Shift / 鼠标右键' },
        { action: 'jump',       label: '跳跃',   sub: '空格' }
      ];

      skills.forEach(s => {
        grid.appendChild(makeChip({
          charId,
          action: s.action,
          kind: 'skill',
          label: s.label,
          sub: s.sub,
          iconBg: color,
          payload: { type: 'skill', charId, action: s.action }
        }));
      });

      card.appendChild(grid);
      box.appendChild(card);
    });
  }

  /* 图标来源: 切换固定用动作 SVG; 其余（含声骸技能）按「图标风格」设置取游戏素材或动作图标 */
  function chipIcon(charId, action, kind) {
    if (kind === 'switch') {
      return { src: ACTION_ICON_PATH.switch, game: false };
    }
    const gameSrc = getSkillIconPath(charId, action);
    return {
      src: resolveSkillIcon(charId, action) || ACTION_ICON_PATH[action],
      game: getIconStyle() === 'game' && !!gameSrc,
      fallback: ACTION_ICON_PATH[action] || ''
    };
  }

  /* 技能图标块: 可点击追加 / 可拖拽插入 */
  function makeChip({ charId, action, kind, label, sub, iconBg, payload }) {
    const el = document.createElement('div');
    el.className = 'ae-chip skill' + (kind === 'switch' ? ' sw' : '');
    el.draggable = true;
    el.title = `${sub}（点=追加到末尾，拖=插入任意位置）`;

    const icon = chipIcon(charId, action, kind);
    // 游戏素材缺失时（该角色还没放对应 png）自动换成动作图标
    const fallbackAttrs = icon.fallback
      ? ` data-img-fallback="fallback-src" data-img-fallback-src="${icon.fallback}" data-img-fallback-remove-class="game"`
      : '';

    el.innerHTML = `
      <div class="ae-chip-icon${icon.game ? ' game' : ''}${action === 'heavy' ? ' is-heavy' : ''}" style="background:${iconBg}">
        <img src="${icon.src}" alt="" draggable="false"${fallbackAttrs}>
      </div>
        <span class="ae-chip-label">${esc(label)}</span>
    `;

    el.addEventListener('dragstart', (e) => {
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', JSON.stringify({ source: 'skill-card', payload }));
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => el.classList.remove('dragging'));

    el.addEventListener('click', () => {
      if (!Timeline.appendSafe(payload)) {
        AppShell.alertDialog(`当前编辑段已达上限 ${Timeline.MAX_STEPS} 步`);
        return;
      }
      scrollTimelineEnd();
    });

    return el;
  }

  /* ---------- 中间: 时间轴 + 底部快捷拖入 ---------- */

  function refreshTimeline() {
    const els = ctx.els;
    els.aeZoom.innerHTML = '';
    Timeline.render(els.aeZoom);

    // 摘要（总时长 / 段步数 / 效应层数 / 警告）搬到统计模块，不再跟时间轴一起滚动
    if (summaryNode && summaryNode.parentNode) summaryNode.remove();
    summaryNode = els.aeZoom.querySelector('.tl-summary');
    if (summaryNode && els.aeStats) els.aeStats.appendChild(summaryNode);

    renderMeta();
    AppAxisEditorTools.applyZoom();
    applySearch(searchKeyword);
    AppAxisEditorTools.renderSelectionBar();
  }

  function renderMeta() {
    const el = ctx.els.aeMeta;
    const startup = Timeline.getStartupSteps().length;
    const loop = Timeline.getLoopSteps().length;
    let startupTime = 0, loopTime = 0, total = 0;
    try {
      startupTime = Simulator.simulate(Timeline.getStartupSteps(), ctx.getTeam()).totalTime || 0;
      loopTime = Simulator.simulate(Timeline.getLoopSteps(), ctx.getTeam()).totalTime || 0;
      total = startupTime + loopTime;
    } catch { /* 模拟失败不阻塞 */ }

    const over = total > targetLength;
    el.innerHTML = `
      <span class="ae-meta-chip">启动轴 ${startup} 步 · ${startupTime.toFixed(1)}s ×1</span>
      <span class="ae-meta-chip">循环轴 ${loop} 步 · ${loopTime.toFixed(1)}s ↻</span>
      <span class="ae-meta-chip ${over ? 'over' : ''}">总轴长 ${total.toFixed(1)}s / 目标 ${targetLength}s${over ? '（超出）' : ''}</span>
    `;
  }

  function scrollTimelineEnd() {
    const el = ctx.els.aeTimeline;
    el.scrollLeft = el.scrollWidth;
  }

  /* ---------- 轴内搜索 ---------- */

  // 只做高亮与定位, 不改动轴数据; 命中数显示在输入框右侧
  function applySearch(keyword) {
    searchKeyword = String(keyword || '').trim();
    const box = ctx.els.aeZoom;
    if (!box) return 0;

    const lower = searchKeyword.toLowerCase();
    let hits = 0;
    box.querySelectorAll('.tl-step').forEach(el => {
      const match = !!lower && el.textContent.toLowerCase().includes(lower);
      el.classList.toggle('search-hit', match);
      el.classList.toggle('search-dim', !!lower && !match);
      if (match) hits += 1;
    });

    if (ctx.els.aeStepSearchCount) {
      ctx.els.aeStepSearchCount.textContent = lower ? `${hits} 处` : '';
    }
    return hits;
  }

  function locateFirstHit() {
    const hit = ctx.els.aeZoom && ctx.els.aeZoom.querySelector('.tl-step.search-hit');
    if (!hit) return;
    const el = ctx.els.aeTimeline;
    el.scrollLeft = Math.max(0, hit.offsetLeft - el.clientWidth / 3);
  }

  /* ---------- 更多菜单 / 轴长 ---------- */

  function isMoreOpen() {
    return !!(ctx.els.aeMoreDropdown && ctx.els.aeMoreDropdown.classList.contains('open'));
  }

  function closeMore() {
    if (ctx.els.aeMoreDropdown) ctx.els.aeMoreDropdown.classList.remove('open');
  }

  // 添加注释：从原底部快捷栏移到「更多」，避免与左侧技能图标重复
  async function addNote() {
    if (Timeline.getSteps().length >= Timeline.MAX_STEPS) {
      AppShell.alertDialog(`当前编辑段已达上限 ${Timeline.MAX_STEPS} 步`);
      return;
    }
    const text = await AppShell.promptDialog('注释内容（例如：--- 第二轮爆发 ---）', '', {
      title: '添加注释',
      placeholder: '输入注释文字'
    });
    if (text === null) return;
    if (!Timeline.appendSafe({ type: 'note', text: text.trim() || '---' })) {
      AppShell.alertDialog(`当前编辑段已达上限 ${Timeline.MAX_STEPS} 步`);
      return;
    }
    scrollTimelineEnd();
  }

  function bindMoreMenu() {
    const els = ctx.els;
    if (!els.aeMoreDropdown || !els.aeMoreBtn) return;

    els.aeMoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      els.aeMoreDropdown.classList.toggle('open');
    });
    document.addEventListener('click', (e) => {
      if (!els.aeMoreDropdown.contains(e.target)) closeMore();
    });

    if (els.aeMoreSaveTeam) {
      els.aeMoreSaveTeam.addEventListener('click', () => {
        closeMore();
        if (typeof ctx.saveTeamAxis === 'function') ctx.saveTeamAxis();
      });
    }
    if (els.aeMoreNote) {
      els.aeMoreNote.addEventListener('click', () => {
        closeMore();
        addNote();
      });
    }
    if (els.aeMoreClear) {
      els.aeMoreClear.addEventListener('click', () => {
        closeMore();
        clearAxis();
      });
    }
  }

  function setTargetLength() {
    const input = ctx.els.aeTargetLength;
    let value = parseInt(input.value, 10);
    if (!Number.isFinite(value) || value < 1) value = 30;
    if (value > 120) value = 120;
    targetLength = value;
    input.value = value;
    try { localStorage.setItem(TARGET_KEY, String(value)); } catch (err) { /* 隐私模式忽略 */ }
    renderMeta();
    if (typeof ctx.pushAxisUpdate === 'function') ctx.pushAxisUpdate();
    ctx.toast(`目标轴长已设为 ${value}s`);
  }

  /* ---------- 清空轴 ---------- */

  async function clearAxis() {
    const total = Timeline.getStartupSteps().length + Timeline.getLoopSteps().length;
    if (!total) {
      ctx.toast('轴已经是空的');
      return;
    }
    const ok = await ctx.confirmDialog(
      `清空启动轴与循环轴的全部 ${total} 步？此操作不可撤销。`,
      { title: '清空轴', okText: '清空', danger: true }
    );
    if (!ok) return;
    if (ctx.resetAxisScope) ctx.resetAxisScope();
    Timeline.clear();
    ctx.els.aeTimeline.scrollLeft = 0;
    ctx.els.aeTimeline.scrollTop = 0;
    ctx.toast('已清空启动轴与循环轴');
  }

  /* ---------- 左右分隔条：调整左栏宽度 ---------- */

  // 左栏最小 220，右侧时间轴至少留 360
  function bindSplitter() {
    if (!ctx.els.aeSplitter) return;
    splitter = AppSplitter.bind({
      handle: ctx.els.aeSplitter,
      target: ctx.els.aeBody,
      cssVar: '--ae-left-w',
      min: LEFT_WIDTH.min,
      max: LEFT_WIDTH.max,
      def: LEFT_WIDTH.def,
      storageKey: LEFT_WIDTH.key,
      dragClass: 'ae-col-resizing',
      maxLimit: () => (ctx.els.aeBody ? ctx.els.aeBody.clientWidth - 360 : LEFT_WIDTH.max)
    });
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;
    if (!els.btnOpenAxisEditor) return;

    els.btnOpenAxisEditor.addEventListener('click', open);
    // 右上角 ✕ 只关闭编辑轴面板，不退出应用；– / □ 继续由 AppWindow 控制窗口
    if (els.aeWinClose) els.aeWinClose.addEventListener('click', close);
    bindMoreMenu();
    bindSplitter();
    AppAxisEditorTools.bindSelectionBar();

    // 轴内搜索: 输入即高亮, 回车定位第一个命中
    if (els.aeStepSearch) {
      els.aeStepSearch.addEventListener('input', () => applySearch(els.aeStepSearch.value));
      els.aeStepSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          locateFirstHit();
        }
      });
    }
    if (els.aeTeamList) {
      els.aeTeamList.addEventListener('click', () => {
        if (ctx.openTeamList) ctx.openTeamList();
      });
    }

    // 队伍变化时刷新左栏与时间轴（队伍列表在面板内切换后同步）
    document.addEventListener('ww:team-changed', () => {
      if (!isOpen) return;
      renderTeam();
      refreshTimeline();
    });

    // 图标风格切换后刷新左侧技能图标
    document.addEventListener('ww:icon-style-changed', () => {
      if (isOpen) renderTeam();
    });

    // 时间轴：滚轮缩放 + 左键拖拽平移 + 右键步骤菜单
    AppAxisEditorTools.bindTimelineTools();

    els.aeTargetLength.addEventListener('change', setTargetLength);
    els.aeTargetLength.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); setTargetLength(); }
    });

    document.addEventListener('keydown', onKey);
  }

  return {
    init,
    bindEvents,
    open,
    close,
    getTargetLength
  };
})();
