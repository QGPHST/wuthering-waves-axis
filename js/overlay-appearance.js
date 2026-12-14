/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗外观配置（玩家自定义预留）
 *
 * 职责:
 *   1. 约束玩家可改的外观字段, 不接受任意 CSS
 *   2. 把配置写成 CSS 变量（字号倍率 / 强调色 / HUD 色 / 卡片尺寸）
 *   3. 浏览器与主进程共用同一套校验（desktop/settings.js require）
 *
 * 扩展方式:
 *   在 DEFAULTS / LIMITS 里加字段 → apply() 里写变量 → 设置页 patch
 *   overlay.appearance 即可, 悬浮窗会自动生效。
 *
 * 纯逻辑模块, 无 DOM 依赖; 不传 root 时 apply 只做校验, 方便单测。
 * ============================================================ */

const OverlayAppearance = (function () {
  'use strict';

  const DEFAULTS = {
    fontScale: 1,     // 0.85 – 1.25: 字号整体倍率
    accent: '',       // #rrggbb: 强调色, 空 = 跟随默认
    hud: '',          // #rrggbb: HUD 结构色, 空 = 跟随默认
    cardRadius: 0,    // 6 – 14 px: 卡片圆角, 0 = 跟随默认
    cardHeight: 0     // 60 – 88 px: 卡片高度, 0 = 跟随默认
  };

  const LIMITS = {
    fontScale: [0.85, 1.25],
    cardRadius: [6, 14],
    cardHeight: [60, 88]
  };

  const HEX = /^#[0-9a-f]{6}$/i;

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  const round = value => Math.round(value * 100) / 100;

  // 把 raw 合并到 base 上: 未提供的字段保留 base, 非法值回落默认 / 清空
  function sanitize(raw, base) {
    const out = Object.assign({}, DEFAULTS, base && typeof base === 'object' ? base : {});
    if (!raw || typeof raw !== 'object') return out;

    if (Number.isFinite(raw.fontScale)) {
      out.fontScale = round(clamp(raw.fontScale, LIMITS.fontScale[0], LIMITS.fontScale[1]));
    }
    if (typeof raw.accent === 'string') {
      out.accent = HEX.test(raw.accent) ? raw.accent.toLowerCase() : '';
    }
    if (typeof raw.hud === 'string') {
      out.hud = HEX.test(raw.hud) ? raw.hud.toLowerCase() : '';
    }
    if (Number.isFinite(raw.cardRadius)) {
      out.cardRadius = raw.cardRadius > 0
        ? Math.round(clamp(raw.cardRadius, LIMITS.cardRadius[0], LIMITS.cardRadius[1]))
        : 0;
    }
    if (Number.isFinite(raw.cardHeight)) {
      out.cardHeight = raw.cardHeight > 0
        ? Math.round(clamp(raw.cardHeight, LIMITS.cardHeight[0], LIMITS.cardHeight[1]))
        : 0;
    }
    return out;
  }

  // 写到 <html> 的 CSS 变量; 未自定义的项移除变量, 回到 overlay.css 的默认值
  function apply(raw, root) {
    const cfg = sanitize(raw);
    const el = root || (typeof document !== 'undefined' ? document.documentElement : null);
    if (!el || !el.style) return cfg;

    el.style.setProperty('--fs-scale', String(cfg.fontScale));

    const write = (name, value) => {
      if (value) el.style.setProperty(name, value);
      else el.style.removeProperty(name);
    };
    write('--accent', cfg.accent);
    write('--hud', cfg.hud);
    write('--card-radius', cfg.cardRadius ? cfg.cardRadius + 'px' : '');
    write('--card-height', cfg.cardHeight ? cfg.cardHeight + 'px' : '');
    return cfg;
  }

  return { DEFAULTS, LIMITS, sanitize, apply };
})();

// Node（主进程 / 单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = OverlayAppearance;
