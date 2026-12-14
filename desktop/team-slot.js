/* ============================================================
 * 鼠标点队伍栏 → 切人槽位识别（纯逻辑）
 *
 * 游戏队伍栏固定在屏幕右侧, 3 个头像纵向排列。
 * 为了让不同分辨率 / 缩放比例都能用, 这里用「相对显示器比例」
 * 描述 3 个槽位中心, 坐标统一使用 Electron 的 DIP（逻辑像素）。
 *
 * 配置字段（均为 0~1 比例）:
 *   x       第 1 槽中心横向位置（相对屏幕宽度）
 *   y       第 1 槽中心纵向位置（相对屏幕高度）
 *   gap     相邻槽位中心间距（相对屏幕高度）
 *   radius  命中半径（相对屏幕短边）
 * ============================================================ */

'use strict';

const DEFAULT_MOUSE_SWITCH = Object.freeze({
  enabled: false,
  x: 0.93,
  y: 0.30,
  gap: 0.11,
  radius: 0.055
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function finite(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

// 归一化配置: 容错旧配置 / 非法值, 保证 3 个槽位落在屏幕内
function normalizeMouseSwitch(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const x = clamp(finite(source.x, DEFAULT_MOUSE_SWITCH.x), 0.5, 1);
  const y = clamp(finite(source.y, DEFAULT_MOUSE_SWITCH.y), 0, 0.8);
  const radius = clamp(finite(source.radius, DEFAULT_MOUSE_SWITCH.radius), 0.01, 0.15);
  const maxGap = Math.max(0.02, (0.98 - y) / 2);
  const gap = clamp(finite(source.gap, DEFAULT_MOUSE_SWITCH.gap), 0.02, Math.min(0.3, maxGap));

  return {
    enabled: !!source.enabled,
    x,
    y,
    gap,
    radius
  };
}

function validRect(rect) {
  return rect &&
    Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
    rect.width > 0 && rect.height > 0;
}

/**
 * 判断点击点落在哪个队伍槽位
 * @param {{x:number,y:number}} point  点击位置（与 bounds 同一坐标空间）
 * @param {{x:number,y:number,width:number,height:number}} bounds 显示器 bounds
 * @param {object} rawConfig mouseSwitch 配置
 * @returns {1|2|3|0} 槽位序号, 0 表示未命中
 */
function detectTeamSlot(point, bounds, rawConfig) {
  const config = normalizeMouseSwitch(rawConfig);
  if (!config.enabled) return 0;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return 0;
  if (!validRect(bounds)) return 0;

  const centerX = bounds.x + bounds.width * config.x;
  // 队伍头像近似圆形, 用屏幕短边作为半径基准, 避免超宽屏横向判定过大
  const radius = Math.max(2, Math.min(bounds.width, bounds.height) * config.radius);

  for (let i = 0; i < 3; i += 1) {
    const centerY = bounds.y + bounds.height * (config.y + config.gap * i);
    if (Math.hypot(point.x - centerX, point.y - centerY) <= radius) {
      return i + 1;
    }
  }
  return 0;
}

module.exports = {
  DEFAULT_MOUSE_SWITCH,
  normalizeMouseSwitch,
  detectTeamSlot
};
