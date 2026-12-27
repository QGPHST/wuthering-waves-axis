/* ============================================================
 * 鸣潮可视化排轴器 · 手柄键帽（Xbox / PlayStation 公共渲染）
 *
 * 纯字符串模块，无依赖、无 DOM 读写、无设备读取与持久化:
 *   GamepadGlyphs.render(pad, options?)  安全内联 SVG 键帽片段；非法输入返回 ''
 *   GamepadGlyphs.label(pad)             可读文本；非法输入返回 ''，支持 I18n
 *
 * pad 白名单: { family: 'xbox' | 'playstation', binding: 'west' | 'lb+west',
 *               hold?: boolean, compact?: boolean }
 * 位置码: south east west north back start ls rs lb rb up right down left lt rt
 * 组合键: 修饰键 lb / rb / lt / rt 在前（如 lb+west）；拒绝 guide、重复键、三键与未知码。
 * 样式: css/gamepad-glyphs.css（主窗口与悬浮窗共用；无 id、无外链字体与资源）。
 * ============================================================ */

const GamepadGlyphs = (function () {
  'use strict';

  const FAMILIES = ['xbox', 'playstation'];
  const CODES = ['south', 'east', 'west', 'north', 'back', 'start', 'ls', 'rs',
    'lb', 'rb', 'up', 'right', 'down', 'left', 'lt', 'rt'];
  const MODS = ['lb', 'rb', 'lt', 'rt'];
  const MAX_BINDING = 24;
  const BINDING_RE = /^[a-z]+(?:\+[a-z]+)?$/;

  const FACE_LABEL = {
    xbox: { south: 'A', east: 'B', west: 'X', north: 'Y' },
    playstation: { south: '×', east: '○', west: '□', north: '△' }
  };
  // back / start 与方向键保存中文词条键，交给 I18n.t 翻译；其余为手柄通用记号
  const PAD_LABEL = {
    xbox: { lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', ls: 'LS', rs: 'RS', back: '视图键', start: '菜单键' },
    playstation: { lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', ls: 'L3', rs: 'R3', back: '创建键', start: '选项键' }
  };
  const DIR_LABEL = { up: '十字键 ↑', right: '十字键 →', down: '十字键 ↓', left: '十字键 ←' };
  const PAD_TEXT = {
    xbox: { lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT' },
    playstation: { lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2' }
  };

  const INK = '#eef1f6';
  const KEY_FILL = '#0d1322';
  const KEY_LINE = 'rgba(255,255,255,0.16)';
  const HOLD_BG = '#ffda93';
  const HOLD_INK = '#1a1610';

  // 面键：Xbox 字母（描边字形）与 PS 四形状；灰度下依靠字形 / 轮廓区分
  const FACE = {
    xbox: {
      south: {
        cls: 'gp-sym--xbox-a', color: '#6fd36a', w: 2.2,
        draw: '<path d="M8.3 17 L12 7 L15.7 17 M9.6 13.7 H14.4"/>'
      },
      east: {
        cls: 'gp-sym--xbox-b', color: '#ff5c5c', w: 2.2,
        draw: '<path d="M9.2 7 V17 M9.2 7 H12.2 C14.9 7 14.9 11.8 12.2 11.8 H9.2 ' +
          'M12.2 11.8 H12.8 C15.6 11.8 15.6 17 12.8 17 H9.2"/>'
      },
      west: {
        cls: 'gp-sym--xbox-x', color: '#4ea8ff', w: 2.3,
        draw: '<path d="M8.9 7 L15.1 17 M15.1 7 L8.9 17"/>'
      },
      north: {
        cls: 'gp-sym--xbox-y', color: '#ffd23f', w: 2.2,
        draw: '<path d="M8.4 7 L12 12.3 L15.6 7 M12 12.3 V17"/>'
      }
    },
    playstation: {
      south: {
        cls: 'gp-sym--ps-cross', color: '#5fb0ff', w: 2.1,
        draw: '<path d="M8.4 8.4 L15.6 15.6 M15.6 8.4 L8.4 15.6"/>'
      },
      east: {
        cls: 'gp-sym--ps-circle', color: '#ff5f73', w: 2.1,
        draw: '<circle cx="12" cy="12" r="4.4"/>'
      },
      west: {
        cls: 'gp-sym--ps-square', color: '#ff7fd0', w: 2.1,
        draw: '<rect x="8" y="8" width="8" height="8" rx="0.8"/>'
      },
      north: {
        cls: 'gp-sym--ps-triangle', color: '#45d6a0', w: 2,
        draw: '<path d="M12 6.9 L16.7 15.7 H7.3 Z"/>'
      }
    }
  };

  // 十字键：外轮廓 + 当前方向填充臂 + 方向小三角
  const DPAD_BASE = 'M10 2.4 H14 A1.6 1.6 0 0 1 15.6 4 V8.4 H20 A1.6 1.6 0 0 1 21.6 10 ' +
    'V14 A1.6 1.6 0 0 1 20 15.6 H15.6 V20 A1.6 1.6 0 0 1 14 21.6 H10 ' +
    'A1.6 1.6 0 0 1 8.4 20 V15.6 H4 A1.6 1.6 0 0 1 2.4 14 V10 A1.6 1.6 0 0 1 4 8.4 H8.4 V4 A1.6 1.6 0 0 1 10 2.4 Z';
  const DPAD = {
    up: {
      on: 'M10 2.4 H14 A1.6 1.6 0 0 1 15.6 4 V8.4 H8.4 V4 A1.6 1.6 0 0 1 10 2.4 Z',
      arrow: 'M12 4.7 L14.1 7.3 H9.9 Z'
    },
    right: {
      on: 'M15.6 8.4 H20 A1.6 1.6 0 0 1 21.6 10 V14 A1.6 1.6 0 0 1 20 15.6 H15.6 Z',
      arrow: 'M19.3 12 L16.7 9.9 V14.1 Z'
    },
    down: {
      on: 'M8.4 15.6 H15.6 V20 A1.6 1.6 0 0 1 14 21.6 H10 A1.6 1.6 0 0 1 8.4 20 Z',
      arrow: 'M12 19.3 L9.9 16.7 H14.1 Z'
    },
    left: {
      on: 'M8.4 8.4 V15.6 H4 A1.6 1.6 0 0 1 2.4 14 V10 A1.6 1.6 0 0 1 4 8.4 Z',
      arrow: 'M4.7 12 L7.3 9.9 V14.1 Z'
    }
  };
  const STICK = { ls: 'L', rs: 'R' };

  /* ---------- 校验 ---------- */

  function parsePad(pad, options) {
    if (!pad || typeof pad !== 'object' || Array.isArray(pad)) return null;
    let family, binding, hold, compact;
    try {
      family = pad.family;
      binding = pad.binding;
      hold = pad.hold === true;
      compact = pad.compact === true ||
        !!(options && typeof options === 'object' && options.compact === true);
    } catch (err) {
      return null;
    }
    if (FAMILIES.indexOf(family) === -1) return null;
    if (typeof binding !== 'string' || !binding || binding.length > MAX_BINDING) return null;
    if (!BINDING_RE.test(binding)) return null;
    const parts = binding.split('+');
    let mod = '';
    let main = parts[0];
    if (parts.length === 2) {
      mod = parts[0];
      main = parts[1];
      if (MODS.indexOf(mod) === -1 || mod === main) return null;
    }
    if (CODES.indexOf(main) === -1) return null;
    return { family, mod, main, hold, compact, binding };
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function tr(key) {
    try {
      if (typeof I18n !== 'undefined' && I18n && typeof I18n.t === 'function') {
        const out = I18n.t(key);
        if (typeof out === 'string' && out) return out;
      }
    } catch (err) { /* 词典异常时回退中文键 */ }
    return key;
  }

  function codeLabel(family, code) {
    const face = FACE_LABEL[family];
    if (face && face[code]) return face[code];
    const padLabel = PAD_LABEL[family];
    if (padLabel && padLabel[code]) return tr(padLabel[code]);
    if (DIR_LABEL[code]) return tr(DIR_LABEL[code]);
    return '';
  }

  function labelOf(p) {
    const mainText = codeLabel(p.family, p.main);
    const base = p.mod ? codeLabel(p.family, p.mod) + ' + ' + mainText : mainText;
    return p.hold ? tr('长按') + ' ' + base : base;
  }

  /* ---------- SVG 片段 ---------- */

  function keyRect(x, y, w, h, r) {
    return `<rect class="gp-key" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ` +
      `fill="${KEY_FILL}" stroke="${KEY_LINE}" stroke-width="1.5"/>`;
  }

  function wrap(transform, inner) {
    return `<g transform="${transform}">${inner}</g>`;
  }

  function at(cx, cy, scale) {
    return `translate(${cx} ${cy}) scale(${scale}) translate(-12 -12)`;
  }

  function symbolAt(family, code, cx, cy, scale) {
    const face = FACE[family] && FACE[family][code];
    if (face) {
      return wrap(at(cx, cy, scale),
        `<g class="gp-sym ${face.cls}" fill="none" stroke="${face.color}" stroke-width="${face.w}" ` +
        `stroke-linecap="round" stroke-linejoin="round">${face.draw}</g>`);
    }
    if (DPAD[code]) {
      const d = DPAD[code];
      return wrap(at(cx, cy, scale),
        `<g class="gp-dpad">` +
        `<path class="gp-dpad-base" d="${DPAD_BASE}" fill="#565e6e" stroke="#8b93a3" stroke-width="1"/>` +
        `<path class="gp-dpad-on" d="${d.on}" fill="${INK}"/>` +
        `<path class="gp-dpad-arrow" d="${d.arrow}" fill="${KEY_FILL}"/>` +
        `</g>`);
    }
    if (STICK[code]) {
      return wrap(at(cx, cy, scale),
        `<g class="gp-sym gp-stick" fill="none" stroke="${INK}" stroke-width="1.8" ` +
        `stroke-linecap="round" stroke-linejoin="round">` +
        `<circle cx="9.4" cy="12" r="4.5"/>` +
        `<text class="gp-txt gp-txt--stick" x="9.4" y="12" text-anchor="middle" ` +
        `dominant-baseline="central" font-size="6.8" font-weight="700" fill="${INK}" ` +
        `stroke="none">${STICK[code]}</text>` +
        `<path class="gp-stick-press" d="M17.6 8.2 V15.4 M15.5 13.3 L17.6 15.6 L19.7 13.3"/>` +
        `</g>`);
    }
    if (code === 'start') {
      return wrap(at(cx, cy, scale),
        `<g class="gp-sym gp-sym--menu" fill="${INK}">` +
        `<rect x="7" y="7.7" width="10" height="2.2" rx="1.1"/>` +
        `<rect x="7" y="10.9" width="10" height="2.2" rx="1.1"/>` +
        `<rect x="7" y="14.1" width="10" height="2.2" rx="1.1"/>` +
        `</g>`);
    }
    if (code === 'back') {
      return wrap(at(cx, cy, scale),
        `<g class="gp-sym gp-sym--view" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round">` +
        `<rect x="6.6" y="6.6" width="8.2" height="6.8" rx="1.8"/>` +
        `<rect x="9.2" y="10.6" width="8.2" height="6.8" rx="1.8"/>` +
        `</g>`);
    }
    const text = PAD_TEXT[family][code] || '';
    return wrap(at(cx, cy, scale),
      `<text class="gp-txt gp-txt--pad" x="12" y="12" text-anchor="middle" ` +
      `dominant-baseline="central" font-size="11.2" font-weight="700" fill="${INK}">${esc(text)}</text>`);
  }

  function plusAt(cx) {
    const half = 2.4;
    return `<path class="gp-plus" d="M${cx - half} 12 H${cx + half} M${cx} ${12 - half} V${12 + half}" ` +
      `fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>`;
  }

  function holdBadge(cx) {
    return `<g class="gp-hold">` +
      `<circle class="gp-hold-bg" cx="${cx}" cy="4.1" r="3" fill="${HOLD_BG}" stroke="${KEY_FILL}" stroke-width="1.2"/>` +
      `<circle class="gp-hold-dot" cx="${cx}" cy="4.1" r="1.15" fill="${HOLD_INK}"/>` +
      `</g>`;
  }

  /* ---------- 公开接口 ---------- */

  function render(pad, options) {
    const p = parsePad(pad, options);
    if (!p) return '';
    const text = labelOf(p);
    if (!text) return '';
    const chord = !!p.mod;
    const parts = [];
    let vbW = 24;
    if (!chord) {
      if (p.compact) {
        vbW = 22;
        parts.push(keyRect(1.25, 1.25, 19.5, 21.5, 6));
        parts.push(symbolAt(p.family, p.main, 11, 12, 0.88));
      } else {
        parts.push(keyRect(1.25, 1.25, 21.5, 21.5, 6.5));
        parts.push(symbolAt(p.family, p.main, 12, 12, 1));
      }
    } else if (p.compact) {
      vbW = 46;
      parts.push(keyRect(1.25, 1.25, 43.5, 21.5, 6.2));
      parts.push(symbolAt(p.family, p.mod, 11.6, 12, 0.82));
      parts.push(plusAt(23));
      parts.push(symbolAt(p.family, p.main, 34.4, 12, 0.82));
    } else {
      vbW = 54;
      parts.push(keyRect(1.25, 1.25, 51.5, 21.5, 6.5));
      parts.push(symbolAt(p.family, p.mod, 13.6, 12, 0.95));
      parts.push(plusAt(27));
      parts.push(symbolAt(p.family, p.main, 40.4, 12, 0.95));
    }
    if (p.hold) parts.push(holdBadge(vbW - 5.2));

    const cls = ['gp-glyph', 'gp-glyph--' + (p.family === 'xbox' ? 'xbox' : 'ps'),
      chord ? 'gp-glyph--chord' : 'gp-glyph--single'];
    if (p.compact) cls.push('gp-glyph--compact');
    if (p.hold) cls.push('gp-glyph--hold');
    return `<svg class="${cls.join(' ')}" xmlns="http://www.w3.org/2000/svg" ` +
      `viewBox="0 0 ${vbW} 24" width="${vbW}" height="24" role="img" ` +
      `aria-label="${esc(text)}" data-family="${p.family}" data-binding="${p.binding}" ` +
      `focusable="false">${parts.join('')}</svg>`;
  }

  function label(pad) {
    const p = parsePad(pad);
    if (!p) return '';
    return labelOf(p);
  }

  return {
    render,
    label
  };
})();

if (typeof window !== 'undefined') window.GamepadGlyphs = GamepadGlyphs;
if (typeof module !== 'undefined' && module.exports) module.exports = GamepadGlyphs;
