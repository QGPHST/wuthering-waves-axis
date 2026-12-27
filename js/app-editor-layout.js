/* ============================================================
 * 鸣潮可视化排轴器 · 编辑布局、侧栏与左右分隔条
 *
 * 从 js/main.js 拆出（1.1.1 结构收尾）:
 *   角色栏 / 详情面板宽度拖动、两侧互相约束、宽度记忆
 * ============================================================ */

const AppEditorLayout = (function () {
  'use strict';

  const EDITOR_SPLIT = {
    sidebar: { min: 260, max: 380, def: 276, varName: '--sidebar-w', key: 'wwaxis_editor_sidebar_w' },
    inspector: { min: 220, max: 420, def: 300, varName: '--inspector-w', key: 'wwaxis_editor_inspector_w' }
  };

  const LAYOUT_KEY = 'wwaxis_editor_layout';
  let editor;
  let layoutApi = null;

  function isStudio() {
    return editor?.dataset.layout === 'studio';
  }

  // 保留原控件、事件和输入值。搜索 / 目标轴长 / 记录 / 多选条已固定归属工作区容器，
  // 这里只迁移经典布局顶部动作栏与队伍栏的入口。
  function bindStudioControls() {
    const mounts = [
      ['#team-bar-name', '#studio-name'],
      ['#btn-overlay', '#studio-follow'],
      ['#btn-overlay-edit', '#studio-follow'],
      ['#team-bar', '#studio-team'],
      ['#btn-team-list', '#team-menu'],
      ['#btn-save-team-axis', '#export-menu'],
      ['#btn-lib', '#export-menu'],
      ['#mode-toggle', '#studio-search']
    ].map(([source, destination]) => {
      const node = document.querySelector(source);
      const home = document.createComment(source);
      node.before(home);
      return { node, home, slot: document.querySelector(destination) };
    });
    return () => {
      for (const { node, home, slot } of mounts) {
        if (!isStudio()) home.after(node);
        else if (slot.matches('.dropdown-menu')) slot.prepend(node);
        else slot.append(node);
      }
      AppOverlay.syncOverlayButton();
      AppAxisEditor.syncLayout();
    };
  }

  function bindStudioHeader() {
    const nav = document.getElementById('nav-rail');
    const toggle = document.getElementById('studio-nav');
    const undo = document.getElementById('studio-undo');
    const redo = document.getElementById('studio-redo');
    const fps = document.getElementById('topbar-fps');
    const fpsHome = fps.parentNode;
    function setNav(open) {
      if (open) nav.append(fps);
      else fpsHome.prepend(fps);
      nav.classList.toggle('studio-nav-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) nav.querySelector('.nav-item.active').focus();
    }
    toggle.addEventListener('click', () => setNav(!nav.classList.contains('studio-nav-open')));
    nav.addEventListener('click', () => setNav(false));
    document.addEventListener('pointerdown', event => {
      if (nav.classList.contains('studio-nav-open') && !nav.contains(event.target) &&
          !toggle.contains(event.target)) setNav(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && nav.classList.contains('studio-nav-open')) {
        event.preventDefault();
        setNav(false);
        toggle.focus();
      }
    }, true);
    undo.addEventListener('click', () => Timeline.undo());
    redo.addEventListener('click', () => Timeline.redo());
    Timeline.onChange(change => {
      undo.disabled = !change.canUndo;
      redo.disabled = !change.canRedo;
    });
  }

  // 两种布局共用一套 DOM、选区和历史。只更新可见范围，不触发轴变更。
  function showPanel(panel) {
    if (!editor?.hasAttribute('data-collapsible') || editor.dataset.panel === panel) return;
    editor.dataset.panel = panel;
    editor.querySelectorAll('[data-editor-panel]').forEach(button => {
      button.setAttribute('aria-expanded', String(button.dataset.editorPanel === panel));
    });
    TimelineVirtual.refresh();
  }

  function bindLayout() {
    const choices = document.querySelectorAll('[data-editor-layout]');
    const moveControls = bindStudioControls();
    bindStudioHeader();
    // 窄窗口容不下导航、两侧常驻面板和时间轴，经典布局共用工作区的侧栏开关。
    const narrow = window.matchMedia('(max-width: 1099px)');
    function syncPanels() {
      editor.toggleAttribute('data-collapsible', isStudio() || narrow.matches);
      TimelineVirtual.refresh();
    }
    narrow.addEventListener('change', syncPanels);
    let studioMode = 'lanes';
    function apply(layout) {
      AppPractice.stop();
      const current = Timeline.getViewMode();
      if (isStudio()) studioMode = current;
      editor.dataset.layout = layout;
      syncPanels();
      const mode = isStudio() ? studioMode : (['lanes', 'keys'].includes(current) ? 'flat' : current);
      Timeline.setViewMode(mode);
      document.querySelectorAll('#mode-toggle .mode-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === mode);
      });
      moveControls();
      if (typeof AppSkillsPanel !== 'undefined' && AppSkillsPanel.render) AppSkillsPanel.render();
      AppStepEdit.refresh();
      const container = document.getElementById('timeline-container');
      if (mode !== current && container.childElementCount) AppAxisEditor.renderInline(container);
      choices.forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.editorLayout === layout));
      });
      TimelineVirtual.refresh();
    }

    let preferred;
    try { preferred = localStorage.getItem(LAYOUT_KEY); } catch { /* 沿用经典布局 */ }
    // 首次进入使用统一工作区，显式选择经典布局或未知旧值时沿用回退页。
    if (preferred === null || preferred === 'studio') apply('studio');
    else syncPanels();

    // 布局切换统一入口：按钮、经典「编辑轴」入口与旧调用方共用同一流程与偏好记忆。
    function setLayout(layout) {
      if (!editor || !['classic', 'studio'].includes(layout)) return false;
      if (editor.dataset.layout === layout) return false;
      AppSplitter.cancelDrags();
      apply(layout);
      try { localStorage.setItem(LAYOUT_KEY, layout); } catch { /* 本次切换仍生效 */ }
      return true;
    }

    // 经典布局「编辑轴」与旧面板调用方：直达同一队伍的工作区，不换队、不覆盖草稿。
    function openStudio() {
      if (!editor) return false;
      setLayout('studio');
      const page = document.querySelector('.page.active');
      if ((!page || page.dataset.page !== 'editor') && typeof AppShell !== 'undefined' && AppShell.showPage) {
        AppShell.showPage('editor');
      }
      return true;
    }

    choices.forEach(button => button.addEventListener('click', () => {
      setLayout(button.dataset.editorLayout);
    }));
    layoutApi = { setLayout, openStudio };
    editor.querySelectorAll('[data-editor-panel]').forEach(button => {
      button.addEventListener('click', () => {
        const panel = button.dataset.editorPanel;
        showPanel(editor.dataset.panel === panel ? '' : panel);
      });
    });
  }

  function bind() {
    const body = document.querySelector('.editor-body');
    if (!body || editor) return;
    editor = body.closest('.page-editor');
    bindLayout();

    const widthOf = selector => {
      const el = body.querySelector(selector);
      return el ? Math.round(el.getBoundingClientRect().width) : 0;
    };

    // 两侧互相约束: 中间排轴区至少留 300px
    const limitFor = side => {
      const cfg = EDITOR_SPLIT[side];
      const other = side === 'sidebar' ? widthOf('.inspector') : widthOf('.sidebar');
      const total = body.clientWidth || window.innerWidth;
      return Math.min(cfg.max, Math.max(cfg.min, total - other - 300));
    };

    ['sidebar', 'inspector'].forEach(side => {
      const cfg = EDITOR_SPLIT[side];
      const splitter = AppSplitter.bind({
        handle: document.getElementById(side === 'sidebar' ? 'split-sidebar' : 'split-inspector'),
        target: body,
        cssVar: cfg.varName,
        min: cfg.min,
        max: cfg.max,
        def: cfg.def,
        storageKey: cfg.key,
        dragClass: 'editor-col-resizing',
        invert: side === 'inspector',
        maxLimit: () => limitFor(side),
        measure: () => widthOf(side === 'sidebar' ? '.sidebar' : '.inspector')
      });
      if (splitter) splitter.restore();
    });
  }

  function setLayout(layout) {
    return layoutApi ? layoutApi.setLayout(layout) : false;
  }

  function openStudio() {
    return layoutApi ? layoutApi.openStudio() : false;
  }

  // 编辑段按钮高亮（启动轴 / 循环轴）
  function syncSegment(els) {
    if (!els.segmentSwitch) return;
    const active = Timeline.getActive();
    els.segmentSwitch.querySelectorAll('.seg-btn').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.segment === active);
    });
  }

  return { bind, isStudio, showPanel, syncSegment, setLayout, openStudio, EDITOR_SPLIT };
})();
