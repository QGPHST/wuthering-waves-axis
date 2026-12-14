/* ============================================================
 * 鸣潮可视化排轴器 · 主题
 *
 * 预设主题只定义「底色 + 强调色」，其余层级色（面板 / 卡片 /
 * 描边 / 文字 / 半透明叠加）全部由算法派生，因此自定义任意
 * 底色与强调色都能得到成套、对比度可用的配色。
 *
 * 本文件在 <head> 中同步加载并立即应用，避免首屏闪白。
 * 设置持久化复用 Storage 的 settings key。
 * ============================================================ */

const Theme = (function () {
  'use strict';

  const SETTINGS_KEY = 'wuthering_axis_settings_v1';

  // 预设：明亮为主，保留一套深色
  const PRESETS = [
    { id: 'mist',     name: '薄雾', mode: 'light', bg: '#f2f5fb', accent: '#4f63e8', desc: '蓝紫 · 清爽' },
    { id: 'mint',     name: '薄荷', mode: 'light', bg: '#f1f8f4', accent: '#0f9d76', desc: '青绿 · 护眼' },
    { id: 'dawn',     name: '晨曦', mode: 'light', bg: '#fdf5ec', accent: '#e07b2c', desc: '暖橙 · 柔和' },
    { id: 'sakura',   name: '樱雾', mode: 'light', bg: '#fdf2f5', accent: '#d9527f', desc: '粉调 · 轻盈' },
    { id: 'graphite', name: '石墨', mode: 'light', bg: '#f4f5f7', accent: '#3f5069', desc: '中性 · 专注' },
    { id: 'midnight', name: '深夜', mode: 'dark',  bg: '#0b0d16', accent: '#6c5ce7', desc: '深色 · 原版' }
  ];

  const DEFAULT_THEME = { preset: 'mist', mode: 'light', bg: '', accent: '' };

  const VARIABLES = [
    'bg', 'bg-panel', 'bg-card', 'bg-hover', 'bg-elevated', 'bg-pop',
    'border', 'border-hi',
    'ink', 'ink-dim', 'ink-mute',
    'accent', 'accent-hi', 'accent-ink', 'accent-soft', 'accent-line',
    'danger', 'danger-soft', 'danger-line',
    'success', 'success-soft', 'success-line',
    'warning', 'warning-soft', 'warning-line',
    'on-accent', 'shadow', 'shadow-sm', 'ring',
    'modal-mask', 'scroll-thumb', 'scroll-thumb-hi', 'spectro-ink'
  ];

  let current = null;

  /* ---------- 颜色工具 ---------- */

  function parseHex(hex) {
    const s = String(hex == null ? '' : hex).trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    const n = parseInt(s, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function clampByte(v) {
    return Math.max(0, Math.min(255, Math.round(v)));
  }

  function toHex(c) {
    return '#' + [c.r, c.g, c.b].map(v => clampByte(v).toString(16).padStart(2, '0')).join('');
  }

  // t=0 取 a，t=1 取 b
  function mix(a, b, t) {
    const A = parseHex(a);
    const B = parseHex(b);
    if (!A || !B) return a;
    return toHex({
      r: A.r + (B.r - A.r) * t,
      g: A.g + (B.g - A.g) * t,
      b: A.b + (B.b - A.b) * t
    });
  }

  function alpha(hex, a) {
    const c = parseHex(hex);
    if (!c) return hex;
    return `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;
  }

  // 相对亮度，用于判断底色明暗与文字反色
  function luminance(hex) {
    const c = parseHex(hex);
    if (!c) return 0;
    const f = v => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }

  // WCAG 对比度（1–21），用于保证自定义配色下文字可读
  function contrast(a, b) {
    const la = luminance(a);
    const lb = luminance(b);
    const hi = Math.max(la, lb);
    const lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  // 把前景色朝黑 / 白推进，直到与背景达到目标对比度
  // 目标无法达成时返回对比度最高的方向（极端中间色兜底）
  function ensureContrast(fg, bg, target) {
    if (contrast(fg, bg) >= target) return fg;
    const toward = luminance(bg) > 0.35 ? '#000000' : '#ffffff';
    let best = fg;
    for (let step = 1; step <= 20; step += 1) {
      const next = mix(fg, toward, step / 20);
      if (contrast(next, bg) > contrast(best, bg)) best = next;
      if (contrast(next, bg) >= target) return next;
    }
    return best;
  }

  // 在深 / 浅两种文字里选对比度更高的一个（accent 上的文字）
  function inkOn(bg) {
    return contrast('#141727', bg) >= contrast('#ffffff', bg) ? '#141727' : '#ffffff';
  }

  /* ---------- 派生配色 ---------- */

  function lightVars(bg, accent) {
    const inkBase = '#111827';
    const panel = mix(bg, '#ffffff', 0.62);
    const card = mix(bg, '#ffffff', 0.94);

    // 自定义底色可能是中间调：正文 / 次要文字都按对比度校正，避免看不清
    let ink = mix(inkBase, accent, 0.1);
    ink = ensureContrast(ink, panel, 7);
    ink = ensureContrast(ink, bg, 7);
    const inkDim = ensureContrast(mix(ink, bg, 0.3), panel, 4.5);
    const inkMute = ensureContrast(mix(ink, bg, 0.46), panel, 3);

    const danger = '#d92b45';
    const success = '#0f9d68';
    const warning = '#a86a12';
    const onAccent = inkOn(accent);

    return {
      'bg': bg,
      'bg-panel': panel,
      'bg-card': card,
      'bg-hover': mix(bg, inkBase, 0.05),
      'bg-elevated': '#ffffff',
      'bg-pop': '#ffffff',
      'border': mix(bg, inkBase, 0.1),
      'border-hi': mix(bg, inkBase, 0.22),
      'ink': ink,
      'ink-dim': inkDim,
      'ink-mute': inkMute,
      'accent': accent,
      'accent-hi': mix(accent, '#000000', 0.18),
      'accent-ink': onAccent,
      'accent-soft': alpha(accent, 0.12),
      'accent-line': alpha(accent, 0.34),
      'danger': danger,
      'danger-soft': alpha(danger, 0.1),
      'danger-line': alpha(danger, 0.3),
      'success': success,
      'success-soft': alpha(success, 0.1),
      'success-line': alpha(success, 0.3),
      'warning': warning,
      'warning-soft': alpha('#e0a02c', 0.16),
      'warning-line': alpha('#d99a26', 0.34),
      'on-accent': onAccent,
      'shadow': '0 10px 28px rgba(15, 23, 42, 0.1)',
      'shadow-sm': '0 2px 8px rgba(15, 23, 42, 0.08)',
      'ring': `0 0 0 2px ${alpha(accent, 0.26)}`,
      'modal-mask': 'rgba(15, 23, 42, 0.32)',
      'scroll-thumb': mix(bg, inkBase, 0.18),
      'scroll-thumb-hi': mix(bg, inkBase, 0.3),
      'spectro-ink': ensureContrast('#a87c12', panel, 4.5),
    };
  }

  function darkVars(bg, accent) {
    const panel = mix(bg, '#ffffff', 0.07);
    const card = mix(bg, '#ffffff', 0.12);

    // 深色主题同样做对比度兜底：半透明强调色 / 过低对比度会被推回可读范围
    let ink = ensureContrast('#e9eaf2', panel, 7);
    ink = ensureContrast(ink, bg, 7);
    const inkDim = ensureContrast(mix(ink, bg, 0.25), panel, 4.5);
    const inkMute = ensureContrast(mix(ink, bg, 0.45), panel, 3);
    const onAccent = inkOn(accent);

    const danger = '#ff5568';
    const success = '#2ed573';
    const warning = '#ffcb6b';

    return {
      'bg': bg,
      'bg-panel': panel,
      'bg-card': card,
      'bg-hover': mix(bg, '#ffffff', 0.19),
      'bg-elevated': mix(bg, '#ffffff', 0.11),
      'bg-pop': mix(bg, '#ffffff', 0.09),
      'border': mix(bg, '#ffffff', 0.18),
      'border-hi': mix(bg, '#ffffff', 0.31),
      'ink': ink,
      'ink-dim': inkDim,
      'ink-mute': inkMute,
      'accent': accent,
      'accent-hi': mix(accent, '#ffffff', 0.34),
      'accent-ink': onAccent,
      'accent-soft': alpha(accent, 0.16),
      'accent-line': alpha(accent, 0.42),
      'danger': danger,
      'danger-soft': alpha(danger, 0.12),
      'danger-line': alpha(danger, 0.34),
      'success': success,
      'success-soft': alpha(success, 0.1),
      'success-line': alpha(success, 0.32),
      'warning': warning,
      'warning-soft': alpha(warning, 0.14),
      'warning-line': alpha(warning, 0.36),
      'on-accent': onAccent,
      'shadow': '0 12px 30px rgba(0, 0, 0, 0.48)',
      'shadow-sm': '0 2px 10px rgba(0, 0, 0, 0.35)',
      'ring': `0 0 0 2px ${alpha(accent, 0.4)}`,
      'modal-mask': 'rgba(4, 6, 14, 0.66)',
      'scroll-thumb': mix(bg, '#ffffff', 0.2),
      'scroll-thumb-hi': mix(bg, '#ffffff', 0.32),
      'spectro-ink': '#ffe082',
    };
  }

  function derive(mode, bg, accent) {
    return mode === 'dark' ? darkVars(bg, accent) : lightVars(bg, accent);
  }

  /* ---------- 归一化 ---------- */

  function normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const presetId = String(src.preset || '');
    const preset = PRESETS.find(p => p.id === presetId);

    if (preset) {
      return { preset: preset.id, mode: preset.mode, bg: preset.bg, accent: preset.accent };
    }

    const bg = parseHex(src.bg) ? String(src.bg).trim() : '#f2f5fb';
    const accent = parseHex(src.accent) ? String(src.accent).trim() : '#4f63e8';
    // 自定义主题：按「深字 / 浅字」谁对比度更高来选模式，
    // 避免中间调（如暖橙）被判成深色后出现浅字压浅底
    const mode = contrast('#111827', bg) >= contrast('#ffffff', bg) ? 'light' : 'dark';
    return { preset: 'custom', mode, bg, accent };
  }

  /* ---------- 应用 ---------- */

  function applyVars(vars) {
    const root = document.documentElement;
    VARIABLES.forEach(key => {
      if (vars[key] != null) root.style.setProperty('--' + key, vars[key]);
    });
    root.setAttribute('data-theme-mode', vars.__mode || 'light');
  }

  // 把底色同步给桌面端，供下次启动的窗口背景使用（浏览器模式静默跳过）
  function syncDesktopBg(theme) {
    try {
      if (!window.wwDesktop || typeof window.wwDesktop.setThemeBg !== 'function') return;
      let bg = String((theme && theme.bg) || '').trim();
      if (/^#[0-9a-f]{3}$/i.test(bg)) {
        bg = '#' + bg.slice(1).split('').map(c => c + c).join('');
      }
      if (/^#[0-9a-f]{6}$/i.test(bg)) window.wwDesktop.setThemeBg(bg).catch(() => {});
    } catch (e) { /* 忽略: 仅影响下次启动的背景色 */ }
  }

  function apply(config) {
    const theme = normalize(config);
    const vars = derive(theme.mode, theme.bg, theme.accent);
    vars.__mode = theme.mode;
    applyVars(vars);
    current = theme;
    return theme;
  }

  /* ---------- 持久化 ---------- */

  function readSettings() {
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (e) {
      return {};
    }
  }

  function writeSettings(patch) {
    try {
      const next = Object.assign(readSettings(), patch);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      return true;
    } catch (e) {
      console.warn('[theme] 保存失败:', e);
      return false;
    }
  }

  function save(config) {
    const theme = apply(config);
    writeSettings({ theme });
    syncDesktopBg(theme);
    return theme;
  }

  function get() {
    return current ? Object.assign({}, current) : normalize(DEFAULT_THEME);
  }

  function presetOf(id) {
    return PRESETS.find(p => p.id === id) || null;
  }

  // 供 UI 预览：返回预设的色板（底 / 面板 / 强调）
  function swatchOf(preset) {
    const vars = derive(preset.mode, preset.bg, preset.accent);
    return {
      bg: vars['bg'],
      panel: vars['bg-panel'],
      accent: vars['accent'],
      border: vars['border']
    };
  }

  function boot() {
    const settings = readSettings();
    const applied = apply(settings.theme || DEFAULT_THEME);
    syncDesktopBg(applied);
    return applied;
  }

  // 立即应用，避免首屏颜色跳变
  try { boot(); } catch (e) { console.warn('[theme] 初始化失败:', e); }

  return {
    PRESETS,
    DEFAULT_THEME,
    normalize,
    derive,
    apply,
    save,
    get,
    presetOf,
    swatchOf,
    boot,
    // 颜色工具（设置面板做即时预览时复用；对比度函数供单测 / 自定义配色校验）
    mix,
    alpha,
    luminance,
    contrast,
    ensureContrast,
    inkOn
  };
})();
