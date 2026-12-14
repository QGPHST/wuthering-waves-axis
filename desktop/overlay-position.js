/* ============================================================
 * 悬浮窗位置计算（纯逻辑, 便于单测）
 *
 * 位置同时保存绝对坐标与「工作区比例」:
 *   - x / y   兼容旧配置, 也用于同一分辨率下的精确恢复
 *   - rx / ry 显示器分辨率或缩放变化后按比例恢复
 * ============================================================ */

'use strict';

function validRect(rect) {
  return rect &&
    Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
    rect.width > 0 && rect.height > 0;
}

function validSize(width, height) {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
}

// 把绝对坐标换算为工作区内的 0~1 比例
function normalizePosition(x, y, workArea) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !validRect(workArea)) return null;
  return {
    rx: (x - workArea.x) / workArea.width,
    ry: (y - workArea.y) / workArea.height
  };
}

function clampToWorkArea(x, y, width, height, workArea) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !validSize(width, height) || !validRect(workArea)) {
    return null;
  }

  const maxX = workArea.x + Math.max(0, workArea.width - width);
  const maxY = workArea.y + Math.max(0, workArea.height - height);

  return {
    x: Math.round(Math.min(Math.max(x, workArea.x), maxX)),
    y: Math.round(Math.min(Math.max(y, workArea.y), maxY))
  };
}

/**
 * 计算悬浮窗应恢复的位置
 * @param {{x?:number,y?:number,rx?:number,ry?:number}} saved 已保存位置
 * @param {{x:number,y:number,width:number,height:number}} workArea 目标显示器工作区
 * @param {number} width 窗口宽度
 * @param {number} height 窗口高度
 * @returns {{x:number,y:number}|null}
 */
function resolvePosition(saved, workArea, width, height) {
  if (!saved || !validRect(workArea) || !validSize(width, height)) return null;

  let x;
  let y;

  // 优先按比例恢复: 分辨率 / DPI 变化后仍保持相对位置
  if (Number.isFinite(saved.rx) && Number.isFinite(saved.ry)) {
    x = workArea.x + saved.rx * workArea.width;
    y = workArea.y + saved.ry * workArea.height;
  } else if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    x = saved.x;
    y = saved.y;
  } else {
    return null;
  }

  return clampToWorkArea(x, y, width, height, workArea);
}

module.exports = {
  normalizePosition,
  clampToWorkArea,
  resolvePosition
};
