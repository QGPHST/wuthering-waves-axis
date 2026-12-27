/* 三人分轨只描述位置。列号就是段内原索引，行号从 0 开始，游戏槽位从 1 开始。 */
const TimelineLanes = (function () {
  'use strict';

  function project(segment, steps, team) {
    const rows = team.map((charId, row) => ({
      slot: row + 1,
      charId,
      missing: !!charId && !getChar(charId),
      indices: []
    }));
    const columns = [];
    const links = [];
    const notes = [];
    const unassigned = [];
    let previous = null;
    let totalTime = 0;

    steps.forEach((step, index) => {
      const type = step.type;
      const charId = type === 'note' ? null : (type === 'switch' ? step.to : step.charId);
      const slotIndex = charId ? team.indexOf(charId) : -1;
      const row = slotIndex < 0 ? null : slotIndex;
      const duration = Simulator.stepDuration(step);
      const column = { index, type, charId, row, start: totalTime, duration };
      columns.push(column);
      totalTime += duration;

      // 注释占用时间与列，但不改变上一次出手的角色。
      if (type === 'note') {
        notes.push(index);
        return;
      }
      // 换队后可能还有队外角色的旧步骤。保留原列，避免错误连到其他队员。
      if (row === null) {
        unassigned.push(index);
        previous = null;
        return;
      }

      rows[row].indices.push(index);
      // 只有明确写入的切人才画切人线。直接跨角色写技能时不推断额外动作。
      if (previous && (type === 'switch' || previous.row === row)) {
        links.push({ from: previous.index, to: index, type: type === 'switch' ? 'switch' : 'continue' });
      }
      previous = column;
    });

    return { segment, rows, columns, links, notes, unassigned, totalTime };
  }

  // 起点是段内前置步骤耗时之和。只改前一步，不给当前动作另存一份绝对时间。
  function shiftStart(columns, index, ticks) {
    const previous = columns[index - 1];
    if (!previous || !columns[index] || !Number.isInteger(ticks)) return null;
    const original = previous.duration;
    // 兼容导入的 0 秒或更高精度时长。拖回原位和撞到下限时不做隐式取整。
    if (!ticks || (ticks < 0 && original <= 0.1)) return { duration: original, delta: 0 };
    const duration = Math.max(1, Math.min(600, Math.round(original * 10) + ticks)) / 10;
    return { duration, delta: duration - original };
  }

  return { project, shiftStart };
})();
