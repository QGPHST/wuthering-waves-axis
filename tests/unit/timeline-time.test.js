/* ============================================================
 * UI-03 · 时间轴视图坐标一致性单测
 *
 * 校验 TimelineTimeView.layout 的纯逻辑：
 *   - 短步最小宽度不修改原始时长
 *   - 卡片起点 / 刻度 / 定位与拖拽落点共用同一份映射
 *   - 连续短步与 200 步长轴的末步可达
 * ============================================================ */

'use strict';

const TimeView = require('../../js/timeline-time-view.js');

let passed = 0;
let failed = 0;

function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log('  ✔ ' + name);
  } else {
    failed += 1;
    console.log('  ✘ ' + name + (detail ? ' — ' + detail : ''));
  }
}

function near(a, b, eps = 0.01) {
  return Math.abs(a - b) <= eps;
}

const DURATIONS = [0.5, 1.6, 2.8, 0.5, 0.5, 1.6, 2.8, 0.1];

/* 1. 默认密度 40 px/s: 宽度与偏移一致 */
{
  const layout = TimeView.layout(DURATIONS, 40);
  check('items 数量与步数一致', layout.items.length === DURATIONS.length);
  check('原始时长不被改写', layout.items.every((item, i) => near(item.duration, DURATIONS[i])));
  check('每步宽度 = max(时长×px/s, 最小可读宽度)',
    layout.items.every((item, i) =>
      near(item.width, Math.max(DURATIONS[i] * 40, layout.minWidth))),
    JSON.stringify(layout.items.map(item => item.width)));
  check('卡片偏移按累计宽度 + 间距递增',
    layout.items.every((item, i) => i === 0
      ? item.x === 0
      : near(item.x, layout.items[i - 1].x + layout.items[i - 1].width + layout.gap)));
  check('短步宽度不低于最小可读宽度',
    layout.items.filter((_, i) => DURATIONS[i] === 0.5 || DURATIONS[i] === 0.1)
      .every(item => item.width >= layout.minWidth));
  check('默认 40 px/s 下 0.5s 切人宽度为 104px', near(layout.items[0].width, 104), String(layout.items[0].width));
}

/* 2. 时间 → 像素映射: 卡片起点 / 终点 / 刻度同源 */
{
  const layout = TimeView.layout(DURATIONS, 40);
  check('每一步起点时间映射到卡片左边缘',
    layout.items.every(item => near(layout.xForTime(item.start), item.x)),
    JSON.stringify(layout.items.map(item => [layout.xForTime(item.start), item.x])));
  const lastItem = layout.items[layout.items.length - 1];
  check('相邻步分界时间与下一步起点一致，末步终点落在最后卡片右边缘',
    layout.items.slice(0, -1).every((item, i) => near(layout.xForTime(item.end), layout.items[i + 1].x)) &&
    near(layout.xForTime(lastItem.end), lastItem.x + lastItem.width));
  check('时间映射单调不回退',
    layout.items.every((item, i) => i === 0 || layout.xForTime(item.start) >=
      layout.xForTime(layout.items[i - 1].end)));
  const last = layout.items[layout.items.length - 1];
  check('末步时间可达（末步终点 = 最后卡片右边缘）',
    near(layout.xForTime(layout.totalTime), last.x + last.width));
  check('刻度坐标与 xForTime 完全一致',
    layout.ticks.every(tick => near(tick.x, layout.xForTime(tick.sec))),
    JSON.stringify(layout.ticks.map(t => [t.sec, t.x, layout.xForTime(t.sec)])));
  check('刻度从 0 秒开始且包含后续刻度',
    layout.ticks[0] && layout.ticks[0].sec === 0 && layout.ticks[0].x === 0 &&
    layout.ticks.length >= 2 &&
    layout.ticks.every((tick, i) => i === 0 || tick.sec > layout.ticks[i - 1].sec));
  check('轨道宽度覆盖全部卡片与最后一个刻度标签',
    layout.totalWidth >= layout.contentWidth &&
    layout.totalWidth >= layout.ticks[layout.ticks.length - 1].x + 32 - 0.01,
    JSON.stringify({ total: layout.totalWidth, content: layout.contentWidth, ticks: layout.ticks }));
}

/* 3. 连续短步: 已知累计时间与起点一致，不靠改写时长 */
{
  const shorts = Array.from({ length: 12 }, () => 0.5);
  const layout = TimeView.layout(shorts, 20);
  const stride = layout.minWidth + layout.gap;
  check('20 px/s 连续 0.5s 短步全部撑到最小宽度',
    layout.items.every((item, i) => near(item.width, layout.minWidth) && near(item.x, i * stride)));
  const expectedStart = [0, 0.5, 1.0, 1.5];
  check('连续短步累计起点时间与卡片左边缘一致',
    expectedStart.every((sec, i) => near(layout.xForTime(sec), layout.items[i].x) &&
      near(layout.xForTime(sec), i * stride)),
    JSON.stringify(expectedStart.map((sec, i) => [sec, layout.xForTime(sec), layout.items[i].x])));
  check('时间刻度不按旧比例 20px/s 错位',
    layout.ticks.every(tick => near(tick.x, layout.xForTime(tick.sec))) &&
    layout.ticks.some(tick => tick.sec >= 5),
    JSON.stringify(layout.ticks));
}

/* 4. 120 px/s 与宽时长: 长步按真实比例展开 */
{
  const layout = TimeView.layout([0.5, 1.6, 2.8], 120);
  check('120 px/s: 0.5s 取最小宽度，1.6s / 2.8s 按时长比例',
    near(layout.items[0].width, layout.minWidth) &&
    near(layout.items[1].width, 192) && near(layout.items[2].width, 336),
    JSON.stringify(layout.items.map(item => item.width)));
  check('120 px/s: 长步内任意时间按线性映射',
    near(layout.xForTime(0.5 + 0.8), layout.items[1].x + 96) &&
    near(layout.xForTime(layout.items[2].start + 1.4), layout.items[2].x + 168));
}

/* 5. 200 步长轴: 尺寸有限、末步可达、刻度不过密 */
{
  const durations = Array.from({ length: 200 }, (_, i) => (i % 3 === 0 ? 0.5 : (i % 3 === 1 ? 1.6 : 2.8)));
  const layout = TimeView.layout(durations, 40);
  const last = layout.items[199];
  check('200 步长轴生成 200 个布局项且偏移单调',
    layout.items.length === 200 && layout.items.every((item, i) => i === 0 || item.x > layout.items[i - 1].x));
  check('200 步长轴末步与累计时间可达',
    near(layout.xForTime(layout.totalTime), last.x + last.width) &&
    layout.totalWidth >= last.x + last.width);
  check('200 步长轴刻度数量受控（按显示密度抽稀）',
    layout.tickStep >= 1 && layout.tickStep <= 60 && layout.ticks.length < 600,
    JSON.stringify({ step: layout.tickStep, ticks: layout.ticks.length }));
  check('200 步时间轴可定位到已知累计起点',
    near(layout.xForTime(100 * 0 + layout.items[150].start), layout.items[150].x));
}

/* 5.5 多个状态合并为带详情的计数 */
{
  const merged = TimeView.statusOf({
    effect: { name: '光噪', next: 3 },
    triggered: true,
    variationFull: false
  });
  check('多个状态合并为计数徽标并保留完整详情',
    merged.count === 3 && merged.text === '✦3' && merged.tone === 'warn' &&
    merged.detail.includes('光噪 ×3') && merged.detail.includes('满层触发') &&
    merged.detail.includes('未满'),
    JSON.stringify(merged));
  check('没有状态时不渲染计数徽标',
    TimeView.statusOf({}).count === 0 && TimeView.statusOf(null).count === 0);
}

/* 6. 边界: 极短步 / 非法时长 / 空列表 */
{
  const layout = TimeView.layout([0.1, 0, -1, 'x', 2.8, null, ''], 40);
  check('极短步保持可读，非法时长回落半秒',
    layout.items.every(item => item.width >= layout.minWidth) &&
    [2, 3, 5, 6].every(i => layout.items[i].duration === 0.5) &&
    near(layout.items[0].duration, 0.1) && near(layout.items[4].duration, 2.8));
  const zero = TimeView.layout([0, 1, 0, 0, 2, 0], 40);
  check('连续零秒步骤保留卡片且不增加后续累计时间',
    zero.totalTime === 3 && zero.items[4].start === 1 && zero.xForTime(0) === 0 &&
    zero.xForTime(1) === zero.items[4].x && zero.items[5].end === 3);
  const mixed = TimeView.layout([...Array(199).fill(0.1), 60], 20);
  check('混合极短与长步时刻度不会局部挤压',
    mixed.ticks.every((tick, i) => !i || tick.x - mixed.ticks[i - 1].x >= 48));
  const empty = TimeView.layout([], 40);
  check('空段布局返回空 items 且刻度从 0 秒开始',
    empty.items.length === 0 && empty.ticks[0].sec === 0 && empty.ticks[0].x === 0);
}

/* 7. 原地刷新复用布局对象 */
{
  const reuse = {};
  const baseDurations = Array(200).fill(0.8);
  const first = TimeView.layout(baseDurations, 40, reuse);
  const firstItem = first.items[0];
  const firstTick = first.ticks[1];
  const nextDurations = baseDurations.slice();
  nextDurations[0] = 1.6;
  const reused = TimeView.layout(nextDurations, 40, reuse);
  const fresh = TimeView.layout(nextDurations, 40);
  check('复用布局对象与全新计算结果一致',
    reused.items === first.items && reused.ticks === first.ticks &&
    reused.items[0] === firstItem && reused.ticks[1] === firstTick &&
    JSON.stringify(reused.items) === JSON.stringify(fresh.items) &&
    JSON.stringify(reused.ticks) === JSON.stringify(fresh.ticks) &&
    reused.totalWidth === fresh.totalWidth && reused.totalTime === fresh.totalTime);
  const shorter = TimeView.layout([0.8, 1.6], 40, reuse);
  const freshShort = TimeView.layout([0.8, 1.6], 40);
  check('复用布局在步数减少时截断且与全新计算一致',
    shorter.items.length === 2 && shorter.ticks.length === freshShort.ticks.length &&
    JSON.stringify(shorter.items) === JSON.stringify(freshShort.items) &&
    JSON.stringify(shorter.ticks) === JSON.stringify(freshShort.ticks));
}

console.log('\n' + '-'.repeat(48));
console.log(`时间轴坐标单测: ${passed + failed} 项 · 通过 ${passed} · 失败 ${failed}`);
if (failed) process.exit(1);
