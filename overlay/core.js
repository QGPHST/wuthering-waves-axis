/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗共享内核
 *
 * 从 overlay.js 拆出（1.1.1 结构收敛）:
 *   DOM 引用 / 播放状态对象 / 双段数据归一化 / 尺寸与素材工具
 *
 * 只提供共享数据与纯工具，不直接绑定事件。
 * 加载顺序: core → render → pointer → play → edit-bar → overlay.js
 * ============================================================ */

const OverlayCore = (function () {
  'use strict';

  const els = {
    root: document.getElementById('overlay-root'),
    viewport: document.getElementById('viewport'),
    track: document.getElementById('track'),
    spacerLeft: document.getElementById('spacer-left'),
    spacerRight: document.getElementById('spacer-right'),
    pointer: document.getElementById('pointer'),
    pointerLabel: document.getElementById('pointer-label'),
    countdownRing: document.getElementById('countdown-ring'),
    countdownNum: document.getElementById('countdown-num'),
    playStatus: document.getElementById('play-status'),
    axisName: document.getElementById('axis-name'),
    emptyHint: document.getElementById('empty-hint'),
    phaseChip: document.getElementById('phase-chip'),
    phaseProgress: document.getElementById('phase-progress'),
    compactKey: document.getElementById('compact-key'),
    headAvatar: document.getElementById('head-avatar'),
    headAvatarImg: document.getElementById('head-avatar-img'),
    headAvatarFallback: document.getElementById('head-avatar-fallback'),
    headChar: document.getElementById('head-char'),
    headAction: document.getElementById('head-action'),
    headNext: document.getElementById('head-next'),
    panelProgress: document.getElementById('panel-progress'),
    panelProgressFill: document.getElementById('panel-progress-fill'),
    adjustPanel: document.getElementById('adjust-panel'),
    btnAdjust: document.getElementById('btn-adjust'),
    btnAdjustClose: document.getElementById('btn-adjust-close'),
    sliderScale: document.getElementById('slider-scale'),
    btnPrev: document.getElementById('btn-prev'),
    btnNext: document.getElementById('btn-next'),
    btnPlay: document.getElementById('btn-play'),
    btnLoop: document.getElementById('btn-loop'),
    btnRestart: document.getElementById('btn-restart'),
    btnSound: document.getElementById('btn-sound'),
    soundIco: document.getElementById('sound-ico'),
    axisSelect: document.getElementById('axis-select'),
    layoutSelect: document.getElementById('layout-select'),
    controls: document.getElementById('overlay-controls'),
    btnPeek: document.getElementById('btn-peek'),
    keyPlay: document.getElementById('oc-key-play'),
    keyPeek: document.getElementById('oc-key-peek'),
    keyLock: document.getElementById('oc-key-lock'),
    btnMinimize: document.getElementById('btn-minimize'),
    btnLockToggle: document.getElementById('btn-lock-toggle'),
    btnLockReveal: document.getElementById('btn-lock-reveal'),
    btnOverlayClose: document.getElementById('btn-overlay-close')
  };

  const ACTION_KEY = {
    normal: 'LMB',
    heavy: 'LMB长按',
    dodge: 'Shift/右键',
    jump: '空格',
    resonance: 'E',
    echo: 'Q',
    assist: '切人',
    ultimate: 'R'
  };

  const ACTION_NAME = {
    normal: '普攻',
    heavy: '重击',
    dodge: '闪避',
    jump: '跳跃',
    resonance: '共鸣技能',
    echo: '声骸技能',
    assist: '协奏技能',
    ultimate: '共鸣解放'
  };

  // 面板设计尺寸: 窗口宽度 / 980 = 整体缩放比例
  const UI_BASE_WIDTH = 980;

  const state = {
    axis: null,
    index: 0,                 // 轨道 DOM 下标（含启动段偏移）
    pointerRatio: 0.3,
    bgAlpha: 0.35,
    contentAlpha: 0.9,
    pointerAlpha: 1,
    scale: 1,
    animation: true,
    showCharName: true,
    editing: false,
    compact: false,
    // 本地预览播放（无 overlayAPI）
    playing: false,
    loop: true,
    localPhase: 'loop',
    localIndex: 0,
    // 主进程状态机快照
    runtimeState: null,
    runtimeMode: 'timed',
    runtimePhase: null,
    runtimeIndex: 0,
    runtimeTotal: 0,
    runtimeStep: null,
    monitor: null,
    countdown: 0,
    peeking: false,
    // 1.0.2: 右上角快捷键角标（play / lock / peek 对应播放按钮与右上角按钮）
    hotkeys: { play: '', lock: '', peek: '' },
    // 1.1.4: 布局 / 提示音 / 悬浮窗内切换的轴文件列表
    layout: 'track',
    sound: false,
    soundVolume: 0.5,
    axisFiles: [],
    activeAxisFile: '',
    // 1.1.1: 按窗口宽度记忆布局（宽度档位 → track/focus/mini）
    layoutsByWidth: {}
  };

  // ?preview=1 强制预览模式: 主进程初始化失败时重载到该模式, 避免半残的 API 状态
  const forcedPreview = typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('preview') === '1';
  const hasAPI = !!window.overlayAPI && !forcedPreview;

  /* ---------- 工具 ---------- */

  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function safeChar(id) {
    try {
      return typeof getChar === 'function' ? getChar(id) : null;
    } catch (err) {
      return null;
    }
  }

  function avatarPath(id) {
    try {
      return typeof getAvatarPath === 'function' ? getAvatarPath(id) : null;
    } catch (err) {
      return null;
    }
  }

  // 图标来源遵循「设置 → 图标风格」: 游戏原图优先，缺图 / 自绘模式回退动作图标
  function skillIconPath(id, action, variant) {
    try {
      if (typeof resolveSkillIcon === 'function') return resolveSkillIcon(id, action, variant);
      const gameIcon = typeof getSkillIconPath === 'function' ? getSkillIconPath(id, action) : null;
      if (gameIcon) return gameIcon;
      return typeof ACTION_ICON_PATH !== 'undefined' ? (ACTION_ICON_PATH[action] || null) : null;
    } catch (err) {
      return null;
    }
  }

  // overlay 页面位于 /overlay/, 资源路径统一提升到项目根
  function assetUrl(path) {
    if (!path) return null;
    if (/^(https?:|file:|data:)/.test(path)) return path;
    try {
      return new URL('../' + path.replace(/^\.?\//, ''), location.href).href;
    } catch (err) {
      return path;
    }
  }

  function elementColor(element) {
    try {
      return (typeof ELEMENT_COLOR !== 'undefined' && ELEMENT_COLOR[element]) || '#6b7280';
    } catch (err) {
      return '#6b7280';
    }
  }

  // 亮色（例如声骸技能的白色光圈）用深色文字, 其余用白字
  function isLightColor(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return false;
    const n = parseInt(m[1], 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 170;
  }

  // 优先使用轴文件里的 input（自定义键位），否则回退默认键帽
  function keyLabel(step, fallback) {
    const raw = step && (step.input || step.inputs);
    if (!raw) return fallback;
    try {
      if (typeof AxisFile !== 'undefined') {
        const label = AxisFile.formatInputLabel(raw);
        if (label) return label;
      }
    } catch (err) { /* 轴文件模块缺失时用默认键帽 */ }
    return fallback;
  }

  // 当前步快照: 本地预览与主进程状态机快照统一入口（只读）
  function currentStepInfo() {
    const phase = hasAPI ? state.runtimePhase : state.localPhase;
    const index = hasAPI ? state.runtimeIndex : state.localIndex;
    const p = phase === 'startup' || phase === 'loop' ? phase : firstPhase();
    const list = stepsOf(p);
    return {
      phase: p,
      index: list.length ? clamp(index, 0, list.length - 1) : 0,
      step: list[list.length ? clamp(index, 0, list.length - 1) : 0] || null
    };
  }

  /* ---------- 双段数据 ---------- */

  // 统一成 { startupSteps, loopSteps }; 旧数据只有 steps 时视为循环轴
  function normalizeAxis(axis) {
    if (!axis || typeof axis !== 'object') {
      return { name: '', team: [], startupSteps: [], loopSteps: [], settings: {} };
    }
    const startupSteps = Array.isArray(axis.startupSteps) ? axis.startupSteps : [];
    const loopSteps = Array.isArray(axis.loopSteps)
      ? axis.loopSteps
      : (Array.isArray(axis.steps) ? axis.steps : []);
    return {
      name: String(axis.name || ''),
      team: Array.isArray(axis.team) ? axis.team : [],
      startupSteps,
      loopSteps,
      loop: axis.loop !== false,
      settings: axis.settings || {},
      // 目标轴长（秒）: 主窗口推送, 状态条用于「已用 / 目标」对比
      targetLength: Number.isFinite(axis.targetLength) ? axis.targetLength : 0
    };
  }

  function counts() {
    return {
      startup: state.axis ? state.axis.startupSteps.length : 0,
      loop: state.axis ? state.axis.loopSteps.length : 0
    };
  }

  function stepsOf(phase) {
    if (!state.axis) return [];
    return phase === 'startup' ? state.axis.startupSteps : state.axis.loopSteps;
  }

  function firstPhase() {
    return counts().startup > 0 ? 'startup' : 'loop';
  }

  function phaseLabel(phase) {
    return phase === 'startup' ? '启动轴' : '循环轴';
  }

  // 阶段内下标 → 轨道 DOM 下标（启动段在前, 循环段在后）
  function domIndex(phase, index) {
    const c = counts();
    if (phase === 'startup') return clamp(index, 0, Math.max(0, c.startup - 1));
    return c.startup + clamp(index, 0, Math.max(0, c.loop - 1));
  }

  // 主窗口设置的目标轴长（秒）: 与主窗口同源 localStorage, 直接读取
  function targetLength() {
    if (state.axis && Number.isFinite(state.axis.targetLength) && state.axis.targetLength > 0) {
      return state.axis.targetLength;
    }
    try {
      const value = Number(localStorage.getItem('wwaxis_target_length'));
      if (Number.isFinite(value) && value >= 1 && value <= 120) return value;
    } catch (err) { /* 隐私模式忽略 */ }
    return 30;
  }

  /* ---------- 整体缩放 ---------- */

  // 窗口边缘拉伸改窗口尺寸, 面板按宽度统一缩放, 顶栏与卡片一起变大
  function applyUiScale() {
    const width = els.root.clientWidth || UI_BASE_WIDTH;
    const scale = Math.max(0.2, width / UI_BASE_WIDTH);
    els.root.style.setProperty('--ui-scale', String(scale));
  }

  return {
    els, state, hasAPI, UI_BASE_WIDTH, ACTION_KEY, ACTION_NAME,
    clamp, esc, safeChar, avatarPath, skillIconPath, assetUrl,
    elementColor, isLightColor, keyLabel, currentStepInfo,
    normalizeAxis, counts, stepsOf, firstPhase, phaseLabel, domIndex,
    targetLength, applyUiScale
  };
})();
