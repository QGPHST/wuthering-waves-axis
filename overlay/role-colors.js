/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗角色分段配色（O7）
 *
 * 纯逻辑，无 DOM / 无存储：
 *   - 优先复用 data/constants.js 的 ELEMENT_COLOR（浏览器全局）
 *   - 同属性角色按队伍槽位顺序分配差异色：首个角色保留属性色，
 *     后续重复属性角色使用角色代表色或动态备用色
 *   - 备用色避开队内全部原始属性色，保证三名同属性也能区分
 *   - 同一队伍、相同槽位结果稳定；按队伍签名做有界缓存
 *
 * 加载顺序: core 之后、role-segments 之前。
 * ============================================================ */

const OverlayRoleColors = (function () {
  'use strict';

  const FALLBACK_ELEMENT = {
    aero: '#7ed957', electro: '#4a9eff', fusion: '#ff6b35',
    glacio: '#00d4ff', havoc: '#a855f7', spectro: '#eed25e',
    neutral: '#9090a0'
  };

  // 角色代表性颜色：仅用于与队内其他角色属性色冲突时
  const CHARACTER_OVERRIDES = {
    suoming: '#ff8079',
    xin: '#8fe0dc'
  };

  // 备用色池：覆盖三名同属性角色，同时与六种属性色保持可辨差异
  const FALLBACK_PALETTE = [
    '#ff8079', '#8fe0dc', '#c9a7ff', '#f79bbd', '#92ddbf', '#ffb86b',
    '#6fd3ff', '#d7e36a', '#ff9ec2', '#7ee0c1', '#b9a0ff', '#ffc46b'
  ];

  const MIN_DISTANCE = 46;
  const CACHE_LIMIT = 32;
  const cache = new Map();

  function elementPalette(override) {
    if (override && typeof override === 'object') return override;
    try {
      if (typeof ELEMENT_COLOR !== 'undefined' && ELEMENT_COLOR) return ELEMENT_COLOR;
    } catch (err) { /* 浏览器外的单测使用内置回退 */ }
    return FALLBACK_ELEMENT;
  }

  function neutral() {
    return elementPalette().neutral || FALLBACK_ELEMENT.neutral;
  }

  function parseHex(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // redmean 近似感知距离，无需引入色彩库
  function distance(a, b) {
    const ca = parseHex(a);
    const cb = parseHex(b);
    if (!ca || !cb) return 0;
    const rmean = (ca[0] + cb[0]) / 2;
    const dr = ca[0] - cb[0];
    const dg = ca[1] - cb[1];
    const db = ca[2] - cb[2];
    const r = dr * dr;
    const g = dg * dg;
    const bl = db * db;
    return Math.sqrt((((512 + rmean) * r) >> 8) + 4 * g + (((767 - rmean) * bl) >> 8));
  }

  function farEnough(color, list) {
    if (!color) return false;
    return !list.some(other => distance(color, other) < MIN_DISTANCE);
  }

  function pickFallback(exclude) {
    let best = FALLBACK_PALETTE[0];
    let bestScore = -1;
    for (let i = 0; i < FALLBACK_PALETTE.length; i += 1) {
      const candidate = FALLBACK_PALETTE[i];
      if (exclude.some(other => String(other).toLowerCase() === candidate.toLowerCase())) continue;
      let score = Infinity;
      for (let j = 0; j < exclude.length; j += 1) {
        score = Math.min(score, distance(candidate, exclude[j]));
      }
      if (score === Infinity) score = MIN_DISTANCE;
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
      if (bestScore >= MIN_DISTANCE * 2) break;
    }
    return best;
  }

  /**
   * assign(team, resolveChar, elementColors?)
   * 返回 { byId, slots, signature }；未知角色由调用方回退 neutral。
   */
  function assign(team, resolveChar, elementColors) {
    const palette = elementPalette(elementColors);
    const lookup = typeof resolveChar === 'function' ? resolveChar : () => null;
    const ids = Array.isArray(team) ? team.map(value => String(value == null ? '' : value)) : [];
    const elements = ids.map(id => {
      const char = lookup(id);
      return char && char.element ? char.element : '';
    });
    const signature = ids.map((id, i) => id + ':' + elements[i]).join('|');
    if (cache.has(signature)) return cache.get(signature);

    // 队内所有原始属性色都要避让，即使该角色的属性色最终没有使用
    const reserved = [];
    elements.forEach(element => {
      const color = palette[element] || palette.neutral || neutral();
      if (!reserved.some(other => String(other).toLowerCase() === String(color).toLowerCase())) {
        reserved.push(color);
      }
    });

    const byId = {};
    const slots = [];
    const usedByElement = new Set();
    const usedColors = [];

    ids.forEach((id, index) => {
      const element = elements[index];
      const base = palette[element] || palette.neutral || neutral();
      let color = base;
      if (element && usedByElement.has(element)) {
        const preferred = CHARACTER_OVERRIDES[id];
        if (preferred && farEnough(preferred, usedColors) && farEnough(preferred, reserved)) {
          color = preferred;
        } else {
          color = pickFallback(usedColors.concat(reserved));
        }
      }
      if (element) usedByElement.add(element);
      usedColors.push(color);
      slots.push(color);
      if (id && !byId[id]) byId[id] = color;
    });

    const result = { byId, slots, elements, signature };
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(signature, result);
    return result;
  }

  function colorOf(map, id, fallback) {
    if (map && id && map.byId && map.byId[id]) return map.byId[id];
    return fallback || neutral();
  }

  return {
    FALLBACK_PALETTE,
    CHARACTER_OVERRIDES,
    MIN_DISTANCE,
    neutral,
    distance,
    farEnough,
    pickFallback,
    assign,
    colorOf
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OverlayRoleColors;
