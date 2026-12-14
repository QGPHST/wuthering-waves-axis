/* ============================================================
 * 鸣潮可视化排轴器 · 编辑轴页左右分隔条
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

  function bind() {
    const body = document.querySelector('.editor-body');
    if (!body) return;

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

  // 编辑段按钮高亮（启动轴 / 循环轴）
  function syncSegment(els) {
    if (!els.segmentSwitch) return;
    const active = Timeline.getActive();
    els.segmentSwitch.querySelectorAll('.seg-btn').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.segment === active);
    });
  }

  return { bind, syncSegment, EDITOR_SPLIT };
})();
