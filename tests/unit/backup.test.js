#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 设置备份（SettingsBackup）与队伍文件（TeamFile）
 * 运行: node tests/unit/backup.test.js
 * ============================================================ */

'use strict';

const path = require('path');

const SettingsBackup = require(path.resolve(__dirname, '..', '..', 'js', 'settings-backup.js'));
const TeamFile = require(path.resolve(__dirname, '..', '..', 'js', 'team-file.js'));

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 设置备份 ---------- */

section('设置备份 create');

const created = SettingsBackup.create({
  app: { language: 'en' },
  theme: { preset: 'graphite', bg: '#112233', accent: 'not-a-color' },
  keymap: { normal: 'KeyJ', switch: ['Digit1', 'Digit2', 'Digit3'], bogus: 'x' },
  play: { normalRepeatMs: 12.5, heavyHoldMs: 5000, timeoutSec: 3, ignoreMismatch: true, loopCountdown: 'yes' },
  overlay: {
    bgAlpha: 2, contentAlpha: -1, pointerRatio: 0.3, scale: 9,
    layout: 'mini', layoutsByWidth: { 1200: 'focus', 99999: 'mini', bad: 'track' },
    appearance: { fontScale: 1.1, accent: '#FFCC00', hud: 'bad', cardRadius: 30, cardHeight: 40 },
    x: 100, y: 200
  },
  teams: [
    { name: '  主队  ', members: ['yinlin', null, 'changli', 'extra'] },
    { members: [] },
    null
  ]
});

eq('format 固定', created.format, 'wwaxis-settings');
eq('version 固定 1', created.version, 1);
eq('语言只允许 en', created.app.language, 'en');
eq('非法强调色被丢弃', created.theme.accent, undefined);
eq('主题合法色保留', created.theme.bg, '#112233');
eq('键位只保留已知键', Object.keys(created.keymap).sort(),
  ['normal', 'switch']);
eq('重击阈值钳制 1500', created.play.heavyHoldMs, 1500);
eq('备份钳制普攻推进间隔', created.play.normalRepeatMs, 50);
eq('非布尔 loopCountdown 被丢弃', created.play.loopCountdown, undefined);
eq('背景透明度钳制 1', created.overlay.bgAlpha, 1);
eq('内容透明度钳制 0', created.overlay.contentAlpha, 0);
eq('缩放钳制 1.5', created.overlay.scale, 1.5);
eq('布局保留', created.overlay.layout, 'mini');
eq('布局宽度只保留合法档位', created.overlay.layoutsByWidth, { 1200: 'focus' });
eq('外观配置随备份保留并校验', created.overlay.appearance, {
  fontScale: 1.1, accent: '#ffcc00', hud: '', cardRadius: 14, cardHeight: 60
});
check('不备份悬浮窗坐标', created.overlay.x === undefined && created.overlay.y === undefined);
eq('队伍名去空格', created.teams[0].name, '主队');
eq('队伍成员截断 3 个', created.teams[0].members.length, 3);
eq('空队伍补 3 槽', created.teams[1].members, [null, null, null]);
eq('空队伍有默认名', created.teams[1].name, '队伍 2');

section('设置备份 parse');

const text = SettingsBackup.serialize(created);
const parsed = SettingsBackup.parse(text);
check('合法备份可解析', parsed.ok === true, JSON.stringify(parsed.errors || parsed));
eq('往返语言一致', parsed.data.app.language, 'en');
eq('备份往返保留普攻推进间隔', parsed.data.play.normalRepeatMs, 50);
check('空文本被拒', SettingsBackup.parse('').ok === false);
check('非法 JSON 被拒', SettingsBackup.parse('{oops').ok === false);
check('format 不对被拒',
  SettingsBackup.parse(JSON.stringify({ format: 'x', version: 1 })).ok === false);
check('version 不对被拒',
  SettingsBackup.parse(JSON.stringify({ format: 'wwaxis-settings', version: 9 })).ok === false);
check('teams 不是数组被拒',
  SettingsBackup.parse(JSON.stringify({ format: 'wwaxis-settings', version: 1, teams: 'x' })).ok === false);
check('超过 30 只队伍被拒', SettingsBackup.parse(JSON.stringify({
  format: 'wwaxis-settings', version: 1, teams: Array.from({ length: 31 }, () => ({}))
})).ok === false);

/* ---------- .wwteam ---------- */

section('队伍文件 create / parse');

const teamFile = TeamFile.create([
  { name: '队伍 A', members: ['yinlin', 'changli', 'jiyan'] },
  { name: '', members: ['yinlin'] }
]);
eq('format 固定', teamFile.format, 'wwteam');
eq('空名自动编号', teamFile.teams[1].name, '队伍 2');
eq('成员补 3 槽', teamFile.teams[1].members, ['yinlin', null, null]);

const teamParsed = TeamFile.parse(TeamFile.serialize(teamFile));
check('合法队伍文件可解析', teamParsed.ok === true, JSON.stringify(teamParsed.errors || teamParsed));
eq('解析队伍数量', teamParsed.teams.length, 2);
check('空文本被拒', TeamFile.parse('').ok === false);
check('非法 JSON 被拒', TeamFile.parse('nope').ok === false);
check('format 不对被拒',
  TeamFile.parse(JSON.stringify({ format: 'wwaxis', version: 1, teams: [] })).ok === false);
check('空队伍列表被拒',
  TeamFile.parse(JSON.stringify({ format: 'wwteam', version: 1, teams: [] })).ok === false);
check('超过 30 只被拒', TeamFile.parse(JSON.stringify({
  format: 'wwteam', version: 1, teams: Array.from({ length: 31 }, () => ({ name: 'x' }))
})).ok === false);

section('队伍文件 merge');

const merged = TeamFile.merge([
  { id: 'a', name: '主队', members: ['yinlin', 'changli', 'jiyan'] },
  { id: 'b', name: '备用', members: ['baizhi', null, null] }
], [
  { name: '主队', members: ['jinhsi', null, null] },
  { name: '新队', members: ['camellya', 'roccia', null] },
  { name: '队伍 3', members: [] }
], 3);

eq('同名覆盖不新增', merged.added, 1);
eq('同名覆盖计数', merged.replaced, 1);
eq('总数受上限约束', merged.teams.length, 3);
eq('同名成员已覆盖', merged.teams[0].members, ['jinhsi', null, null]);
eq('原队伍保留', merged.teams[1].name, '备用');
check('超过上限给出警告', merged.warnings.length >= 1);

const existing = [{ id: 'original', name: '主队', members: ['yinlin', null, 'jiyan'] }];
const same = TeamFile.merge(existing, TeamFile.create(existing).teams);
eq('相同队伍往返导入不计为覆盖', [same.replaced, same.replacedIds], [0, []]);
const moved = TeamFile.merge(existing, [{ name: '主队', members: ['yinlin', 'jiyan', null] }]);
eq('同名成员换槽属于编成变化', moved.replacedIds, ['original']);
const duplicate = TeamFile.merge(existing, [...moved.teams, ...existing]);
eq('重复导入以最终编成为准', duplicate.replacedIds, []);
eq('同名不同成员的两支队伍原样往返均保留', TeamFile.merge(
  [...existing, { ...moved.teams[0], id: 'other' }], [...existing, ...moved.teams]
).replacedIds, []);

const full = TeamFile.merge(
  Array.from({ length: 30 }, (_, i) => ({ name: '队伍 ' + (i + 1), members: [] })),
  [{ name: '第 31 只', members: [] }],
  30
);
eq('30 只上限不再追加', full.teams.length, 30);
eq('超限新增为 0', full.added, 0);
check('超限有警告', full.warnings.some(w => w.includes('上限')));

/* ---------- 未知角色 ---------- */

// 提供最小 getChar 让未知角色走警告分支
global.getChar = id => (id === 'yinlin' ? { id } : null);
const unknown = TeamFile.parse(JSON.stringify({
  format: 'wwteam',
  version: 1,
  teams: [{ name: '含未知角色', members: ['yinlin', 'nobody', null] }]
}));
check('未知角色仍可导入', unknown.ok === true);
eq('未知角色被置空', unknown.teams[0].members, ['yinlin', null, null]);
check('未知角色给出警告', unknown.warnings.length === 1);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`备份 / 队伍文件单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
