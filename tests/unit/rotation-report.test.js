#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/rotation-report.js（推荐轴生成报告 · 任务 D）
 *
 * 覆盖:
 *   报告规范化 / 缺字段 / 缺 report 兼容 / 冷却与切人校验 /
 *   折叠与键盘 / 安全文本渲染 / 过期判定 /
 *   app-roster 生成流程（成功 · 缺少报告 · 重新生成 · 失败 · 取消）
 * 运行: node tests/unit/rotation-report.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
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

// 取样式表里某条规则的花括号内容，用于守住布局契约
function cssRule(css, selector) {
  const start = css.indexOf(selector + ' {');
  if (start < 0) return '';
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return close < 0 ? '' : css.slice(open + 1, close);
}

/* ---------- 最小假 DOM ---------- */

function makeText(value, parent) {
  const node = { nodeType: 3, nodeValue: String(value), parentNode: parent || null };
  Object.defineProperty(node, 'textContent', { get() { return node.nodeValue; } });
  return node;
}

function makeEl(doc, tag) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    id: '',
    hidden: false,
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    ownerDocument: doc
  };
  Object.defineProperty(el, 'className', {
    get() { return Array.from(classes).join(' '); },
    set(value) {
      classes.clear();
      String(value || '').split(/\s+/).filter(Boolean).forEach(name => classes.add(name));
    }
  });
  el.classList = {
    add: name => classes.add(name),
    remove: name => classes.delete(name),
    contains: name => classes.has(name),
    toggle(name, force) {
      const on = force === undefined ? !classes.has(name) : !!force;
      if (on) classes.add(name); else classes.delete(name);
      return on;
    }
  };
  Object.defineProperty(el, 'firstChild', { get() { return el.children[0] || null; } });
  Object.defineProperty(el, 'textContent', {
    get() { return el.children.map(child => child.textContent).join(''); },
    set(value) {
      el.children.length = 0;
      if (value !== '' && value !== null && value !== undefined) {
        el.children.push(makeText(value, el));
      }
    }
  });
  el.setAttribute = (name, value) => {
    attrs[name] = String(value);
    if (name === 'id') el.id = String(value);
  };
  el.getAttribute = name => (name in attrs ? attrs[name] : null);
  el.hasAttribute = name => name in attrs;
  el.appendChild = child => { child.parentNode = el; el.children.push(child); return child; };
  el.insertBefore = (child, ref) => {
    const index = ref ? el.children.indexOf(ref) : -1;
    if (index < 0) el.children.push(child); else el.children.splice(index, 0, child);
    child.parentNode = el;
    return child;
  };
  el.removeChild = child => {
    const index = el.children.indexOf(child);
    if (index >= 0) el.children.splice(index, 1);
    child.parentNode = null;
    return child;
  };
  el.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  el.dispatch = (type, event) => (listeners[type] || []).forEach(fn => fn(event || { type }));
  el.querySelectorAll = () => [];
  el.querySelector = () => null;
  return el;
}

function makeDocument() {
  const doc = { nodeType: 9, title: '' };
  const listeners = {};
  doc.documentElement = makeEl(doc, 'html');
  doc.body = makeEl(doc, 'body');
  doc.createElement = tag => makeEl(doc, tag);
  doc.getElementById = id => {
    let found = null;
    const walk = node => {
      node.children.forEach(child => {
        if (found || child.nodeType !== 1) return;
        if (child.id === id) found = child;
        else walk(child);
      });
    };
    walk(doc.body);
    return found;
  };
  doc.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  doc.dispatchEvent = event => {
    (listeners[event.type] || []).forEach(fn => fn(event));
    return true;
  };
  const area = makeEl(doc, 'div');
  area.className = 'timeline-area';
  const timeline = makeEl(doc, 'div');
  timeline.id = 'timeline-container';
  area.appendChild(timeline);
  doc.body.appendChild(area);
  doc.make = tag => makeEl(doc, tag);
  doc.timelineContainer = timeline;
  return doc;
}

function textOf(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.nodeValue;
  return node.children.map(textOf).join('');
}

function walkEls(node, out) {
  const list = out || [];
  (node.children || []).forEach(child => {
    if (child.nodeType !== 1) return;
    list.push(child);
    walkEls(child, list);
  });
  return list;
}

function sectionTitles(host) {
  return walkEls(host)
    .filter(el => el.classList.contains('rot-report-sec-title'))
    .map(el => textOf(el));
}

/* ---------- 载入被测模块 ---------- */

const dom = makeDocument();
const alerts = [];
const toasts = [];
let teamState = ['shorekeeper', 'sanhua'];
let confirmAnswer = true;
let nextResult = null;

function makeTimeline() {
  const segments = { startup: [], loop: [] };
  const listeners = [];
  return {
    segments,
    getStartupSteps: () => segments.startup.slice(),
    getLoopSteps: () => segments.loop.slice(),
    setSegmentSteps(segment, steps) {
      segments[segment] = Array.isArray(steps) ? steps.slice() : [];
      listeners.forEach(fn => fn({ viewOnly: false }));
    },
    setActive: () => 'loop',
    onChange: fn => listeners.push(fn),
    emit: () => listeners.forEach(fn => fn({ viewOnly: false }))
  };
}

const timeline = makeTimeline();
const els = {
  charList: dom.make('div'),
  filterBar: dom.make('div'),
  categorySwitch: dom.make('div'),
  charSearch: dom.make('input'),
  charSearchClear: dom.make('button'),
  filterToggle: dom.make('button'),
  filterCount: dom.make('span'),
  btnGenerate: dom.make('button'),
  timelineContainer: dom.timelineContainer,
  filters: {}
};

const sandbox = {
  console,
  document: dom,
  window: { addEventListener() {} },
  CustomEvent: class {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  },
  Storage: { getSettings: () => ({}), saveSettings: () => true },
  AppRosterMechanics: { init() {}, render() {} },
  AppRosterTooltip: { init() {}, show() {}, move() {}, hide() {} },
  CharacterModes: { current: () => ({}) },
  AppShell: {
    alertDialog: message => alerts.push(String(message)),
    confirmDialog: async () => confirmAnswer,
    restartAnimation() {}
  },
  Timeline: timeline,
  Recommend: {
    generateRotation: ids => (typeof nextResult === 'function' ? nextResult(ids) : nextResult)
  }
};
vm.createContext(sandbox);

[
  'data/constants.js',
  'data/mechanics.js',
  'data/characters.js',
  'data/character-kits.js',
  'data/i18n-en.js',
  'data/character-index.js',
  'data/teams.js',
  'data/i18n-en-base.js',
  'data/character-operations.js',
  'js/axis-v4.js',
  'js/step-model.js',
  'js/axis-file.js',
  'js/simulator.js',
  'js/step-warnings.js',
  'js/i18n-rules.js',
  'js/i18n.js',
  'js/rotation-report.js',
  'js/app-roster.js'
].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});

const { RotationReport, AppRoster, I18n } = vm.runInContext(
  '({ RotationReport, AppRoster, I18n })', sandbox);

if (!RotationReport || !AppRoster) {
  console.error('无法载入 RotationReport / AppRoster');
  process.exit(1);
}

const bridge = {
  els,
  getTeam: () => teamState.slice(),
  setTeam: next => { teamState = Array.isArray(next) ? next.slice(0, 3) : []; },
  onTeamChanged() {},
  toast: message => toasts.push(String(message)),
  applyAxisSettings() {}
};
AppRoster.init(bridge);
AppRoster.bindEvents();

/* ---------- 夹具 ---------- */

const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action }, extra || {});
const swap = to => ({ type: 'switch', to });

const startupSteps = [
  swap('shorekeeper'),
  skill('shorekeeper', 'resonance'),
  skill('shorekeeper', 'ultimate'),
  swap('sanhua'),
  skill('sanhua', 'resonance')
];
const loopSteps = [
  swap('shorekeeper'),
  skill('shorekeeper', 'resonance'),
  skill('shorekeeper', 'ultimate'),
  swap('sanhua'),
  skill('sanhua', 'resonance')
];
const clone = list => JSON.parse(JSON.stringify(list));

const fullReport = {
  score: 87.5,
  breakdown: { outro: 20, completeness: 22, order: 12, continuity: 13, uptime: 8, switches: 4, complexity: 4 },
  strategy: '常规接力',
  order: ['shorekeeper', 'sanhua', 'shorekeeper'],
  startupTime: 12.34,
  loopTime: 25.6,
  wait: 1.5,
  shortIds: ['sanhua'],
  transitionIds: ['shorekeeper'],
  fillerIds: [],
  fallbackIds: ['camellya'],
  compressed: 6,
  savedSeconds: 2.4,
  omittedGroups: ['可选组A'],
  legacyTrimmed: 2,
  candidates: 6,
  validCandidates: 4,
  conditional: ['协奏满后切人（实际需确认）']
};

async function main() {

  /* ---------- 1. 报告规范化 ---------- */

  section('报告规范化');

  const normalized = RotationReport.normalize(fullReport, {
    startupSteps, loopSteps, teamIds: ['shorekeeper', 'sanhua']
  });

  check('report 含全部约定字段', [
    'score', 'breakdown', 'strategy', 'order', 'startupTime', 'loopTime', 'wait',
    'shortIds', 'transitionIds', 'fillerIds', 'fallbackIds', 'compressed', 'savedSeconds',
    'omittedGroups', 'legacyTrimmed', 'candidates', 'validCandidates', 'conditional'
  ].every(key => Object.prototype.hasOwnProperty.call(normalized, key)));

  eq('score 保持数值', normalized.score, 87.5);
  eq('breakdown 保留七项', Object.keys(normalized.breakdown),
    ['outro', 'completeness', 'order', 'continuity', 'uptime', 'switches', 'complexity']);
  eq('order 保留重复出场', normalized.order, ['shorekeeper', 'sanhua', 'shorekeeper']);
  eq('时间单位为秒', [normalized.startupTime, normalized.loopTime], [12.34, 25.6]);
  eq('角色集合为 ID 数组', [normalized.shortIds, normalized.transitionIds, normalized.fallbackIds],
    [['sanhua'], ['shorekeeper'], ['camellya']]);
  eq('省略组与裁剪数量', [normalized.omittedGroups, normalized.legacyTrimmed], [['可选组A'], 2]);
  eq('候选统计', [normalized.candidates, normalized.validCandidates], [6, 4]);
  check('conditional 合并步骤提示里待确认的条件',
    normalized.conditional.includes('协奏满后切人（实际需确认）') &&
    normalized.conditional.includes('变奏入场（需协奏就绪）') === false);

  const fromSets = RotationReport.normalize({
    shortIds: new Set(['sanhua', 'sanhua']),
    omittedGroups: [{ label: '可选组B' }, { text: '可选组C' }],
    legacyTrimmed: ['camellya'],
    compressed: [1, 2, 3],
    order: 'not-an-array'
  }, { startupSteps, loopSteps, teamIds: ['shorekeeper', 'sanhua'] });

  eq('Set 形态的集合转成去重数组', fromSets.shortIds, ['sanhua']);
  eq('对象形态的省略组转成文本', fromSets.omittedGroups, ['可选组B', '可选组C']);
  eq('数组形态的裁剪给数量与 ID', [fromSets.legacyTrimmed, fromSets.legacyTrimmedIds], [1, ['camellya']]);
  eq('数组形态的压缩给数量', fromSets.compressed, 3);
  check('order 非数组时从步骤推导', fromSets.order.length > 0 &&
    fromSets.order[0] === 'shorekeeper');
  check('缺少数值时保持 null 而不编造', fromSets.score === null && fromSets.wait === null);
  check('缺少时间时用模拟器估算', Number.isFinite(fromSets.startupTime) && Number.isFinite(fromSets.loopTime));

  eq('normalize 对空输入返回 null', RotationReport.normalize(null), null);
  eq('normalize 对非对象返回 null', RotationReport.normalize('x'), null);

  /* ---------- 2. 冷却与切人校验 ---------- */

  section('冷却与切人校验');

  const checks = RotationReport.verify(startupSteps, loopSteps, ['shorekeeper', 'sanhua']);
  check('verify 返回校验结果', !!checks && Array.isArray(checks.cooldown));
  check('沿用 StepWarnings 检出共鸣解放冷却冲突', checks.cooldown.length > 0 &&
    checks.cooldown.some(text => text.includes('冷却')));
  check('冷却冲突标注段落与步号', checks.cooldown.some(text => text.includes('循环轴') && text.includes('第')));
  eq('合法切人不产生问题', checks.switchIssues, []);
  check('存在冲突时 ok 为 false', checks.ok === false);

  const badLoop = [
    swap('sanhua'),                       // 启动轴结束时已在场
    skill('shorekeeper', 'resonance'),    // 技能归属与在场角色不一致
    swap('nobody')                        // 队外角色
  ];
  const badChecks = RotationReport.verify(startupSteps, badLoop, ['shorekeeper', 'sanhua']);
  check('重复切入在场角色被检出',
    badChecks.switchIssues.some(text => text.includes('重复切入')));
  check('技能归属不一致被检出',
    badChecks.switchIssues.some(text => text.includes('技能归属')));
  check('队外切换目标被检出',
    badChecks.switchIssues.some(text => text.includes('队外')));

  eq('两段都为空时不返回校验', RotationReport.verify([], [], ['shorekeeper']), null);

  /* ---------- 3. 渲染：折叠、键盘、安全文本 ---------- */

  section('渲染与折叠');

  RotationReport.show({ startupSteps, loopSteps, report: fullReport }, { teamIds: ['shorekeeper', 'sanhua'] });

  const host = dom.getElementById('rotation-report');
  check('报告面板挂在时间轴之前', !!host && host.parentNode === dom.timelineContainer.parentNode);
  check('面板不隐藏且标记为当前', host.hidden === false && host.dataset.state === 'current');

  const head = host.children[0];
  const body = host.children[1];
  check('摘要头是原生按钮（键盘可聚焦）', head.tagName === 'BUTTON');
  eq('默认折叠', [head.getAttribute('aria-expanded'), body.hidden], ['false', true]);
  check('摘要含策略 / 评分 / 两段模拟时长',
    textOf(head).includes('常规接力') && textOf(head).includes('87.5') &&
    textOf(head).includes('12.3') && textOf(head).includes('25.6') && textOf(head).includes('模拟'));

  head.dispatch('click');
  const headAfter = dom.getElementById('rotation-report').children[0];
  const bodyAfter = dom.getElementById('rotation-report').children[1];
  eq('点击后展开', [headAfter.getAttribute('aria-expanded'), bodyAfter.hidden], ['true', false]);

  const titles = sectionTitles(dom.getElementById('rotation-report'));
  eq('展开后展示的分区', titles, [
    '出场顺序', '分项得分', '专属与回退手法', '按键间隔压缩',
    '自动等待', '冷却与切人校验', '候选统计', '尚待实战确认的条件'
  ]);
  const bodyText = textOf(bodyAfter);
  check('出场顺序保留重复', bodyText.includes('守岸人 → 散华 → 守岸人'));
  check('分项得分带满分', bodyText.includes('延奏适配 20 / 25') && bodyText.includes('操作复杂度 4 / 5'));
  check('专属与回退手法分列', bodyText.includes('专属手法') && bodyText.includes('回退手法') &&
    bodyText.includes('短版手法') && bodyText.includes('过渡手法'));
  check('压缩按键数与节省秒数', bodyText.includes('压缩 6 处按键间隔') && bodyText.includes('2.4'));
  check('省略组与回退裁剪', bodyText.includes('可选组A') && bodyText.includes('裁剪通用回退动作 2 步'));
  check('自动等待单独展示', bodyText.includes('循环入口自动等待 1.5 秒'));
  check('冷却与切人校验给出结论', bodyText.includes('冷却冲突') && bodyText.includes('未发现切人问题'));
  check('候选统计', bodyText.includes('4/6'));
  check('待确认条件标注未验证', bodyText.includes('尚待实战确认的条件') &&
    bodyText.includes('未经实战验证') && bodyText.includes('协奏满后切人（实际需确认）'));
  check('时长标注为模拟估算', bodyText.includes('时长为本地模拟估算，非实战测量值'));
  check('不把协奏显示为已验证', !/协奏(已|就绪已)/.test(bodyText));

  // 键盘：Esc 收起，再点击展开
  headAfter.dispatch('keydown', { type: 'keydown', key: 'Escape' });
  eq('Esc 收起', dom.getElementById('rotation-report').children[0].getAttribute('aria-expanded'), 'false');
  dom.getElementById('rotation-report').children[0].dispatch('click');
  eq('再次点击重新展开', dom.getElementById('rotation-report').children[0].getAttribute('aria-expanded'), 'true');

  section('安全文本渲染');

  const evil = '<img src=x onerror=alert(1)>';
  RotationReport.show({
    startupSteps,
    loopSteps,
    report: Object.assign({}, fullReport, {
      strategy: evil,
      conditional: ['<script>alert(1)</script>'],
      omittedGroups: ['<b>组</b>']
    })
  }, { teamIds: ['shorekeeper', 'sanhua'] });

  const evilHost = dom.getElementById('rotation-report');
  const tags = walkEls(evilHost).map(el => el.tagName);
  check('不生成任何注入标签', !tags.includes('IMG') && !tags.includes('SCRIPT') && !tags.includes('B'));
  check('危险文本按纯文本保留', textOf(evilHost).includes(evil) &&
    textOf(evilHost).includes('<script>alert(1)</script>'));
  check('源码不拼接 HTML',
    !fs.readFileSync(path.join(ROOT, 'js', 'rotation-report.js'), 'utf8').includes('innerHTML'));

  /* ---------- 4. 无数据项不展示 ---------- */

  section('无数据项不展示');

  RotationReport.show({
    startupSteps: [],
    loopSteps: [],
    report: { score: 60 }
  }, { teamIds: [] });

  const minimalHost = dom.getElementById('rotation-report');
  check('只有评分时不展示空分区', sectionTitles(minimalHost).length === 0);
  check('摘要只显示评分', textOf(minimalHost.children[0]).includes('60') &&
    !textOf(minimalHost.children[0]).includes('启动'));

  /* ---------- 5. 过期判定 ---------- */

  section('过期判定');

  RotationReport.show({ startupSteps, loopSteps, report: fullReport }, { teamIds: ['shorekeeper', 'sanhua'] });
  check('刚生成时不是过期', RotationReport.current().stale === false);

  const changed = RotationReport.sync({
    teamIds: ['shorekeeper', 'sanhua'],
    startupSteps,
    loopSteps: loopSteps.concat([skill('sanhua', 'echo')])
  });
  check('轴被修改后判定过期', changed === true && RotationReport.current().stale === true);
  const staleHost = dom.getElementById('rotation-report');
  check('过期时摘要带标记', textOf(staleHost.children[0]).includes('已过期'));
  check('过期时正文声明不代表当前轴',
    textOf(staleHost.children[1]).includes('报告已过期') && textOf(staleHost.children[1]).includes('不代表当前轴'));
  check('过期面板状态标记', staleHost.dataset.state === 'stale');

  const restored = RotationReport.sync({ teamIds: ['shorekeeper', 'sanhua'], startupSteps, loopSteps });
  check('恢复原轴后不再过期', restored === false && RotationReport.current().stale === false);

  const teamChanged = RotationReport.sync({ teamIds: ['shorekeeper', 'camellya'], startupSteps, loopSteps });
  check('队伍更换后判定过期', teamChanged === true);

  /* ---------- 6. 生成流程（app-roster 接线） ---------- */

  section('生成流程 · 成功');

  timeline.segments.startup = [];
  timeline.segments.loop = [];
  alerts.length = 0;
  toasts.length = 0;
  confirmAnswer = true;
  nextResult = { startupSteps: clone(startupSteps), loopSteps: clone(loopSteps), report: fullReport };

  await AppRoster.generateRotation();

  eq('启动轴写入时间轴', timeline.getStartupSteps().length, startupSteps.length);
  eq('循环轴写入时间轴', timeline.getLoopSteps().length, loopSteps.length);
  check('生成后有报告', RotationReport.hasReport() === true);
  check('报告不是过期状态', RotationReport.current().stale === false);
  check('提示照旧给出步数与时长', toasts.length === 1 && toasts[0].includes('已生成推荐轴'));
  check('报告不写入轴步骤',
    !JSON.stringify(timeline.getStartupSteps()).includes('report') &&
    !JSON.stringify(timeline.getLoopSteps()).includes('report'));
  check('未弹任何警告框', alerts.length === 0);

  section('生成流程 · 缺少 report（兼容旧逻辑）');

  nextResult = { startupSteps: clone(startupSteps), loopSteps: clone(loopSteps) };
  await AppRoster.generateRotation();

  const noReportHost = dom.getElementById('rotation-report');
  check('缺少 report 时轴照常写入', timeline.getLoopSteps().length === loopSteps.length);
  check('缺少 report 时不显示面板', noReportHost.hidden === true && noReportHost.children.length === 0);
  check('缺少 report 时不保留旧报告', RotationReport.hasReport() === false);
  check('缺少 report 时仍给出提示', toasts.length === 2);

  section('生成流程 · 重新生成');

  nextResult = { startupSteps: clone(startupSteps), loopSteps: clone(loopSteps), report: fullReport };
  await AppRoster.generateRotation();
  RotationReport.setExpanded(true);
  const secondReport = Object.assign({}, fullReport, { score: 91, strategy: '多次切入' });
  nextResult = { startupSteps: clone(startupSteps), loopSteps: clone(loopSteps), report: secondReport };
  await AppRoster.generateRotation();

  const regenHost = dom.getElementById('rotation-report');
  check('重新生成后报告被替换', RotationReport.current().report.score === 91 &&
    textOf(regenHost.children[0]).includes('多次切入'));
  check('重新生成后不是过期', RotationReport.current().stale === false);
  check('重新生成保留展开状态', RotationReport.isExpanded() === true &&
    regenHost.children[0].getAttribute('aria-expanded') === 'true');

  section('生成流程 · 失败');

  const beforeStartup = JSON.stringify(timeline.getStartupSteps());
  const beforeLoop = JSON.stringify(timeline.getLoopSteps());
  alerts.length = 0;
  nextResult = { startupSteps: [], loopSteps: [], error: '已录入手法无法在30秒内完整安排，已保留原轴。' };
  await AppRoster.generateRotation();

  check('失败时保留原轴',
    JSON.stringify(timeline.getStartupSteps()) === beforeStartup &&
    JSON.stringify(timeline.getLoopSteps()) === beforeLoop);
  check('失败时给出原因', alerts.length === 1 && alerts[0].includes('已保留原轴'));
  check('失败时不覆盖上一次报告',
    RotationReport.hasReport() === true && RotationReport.current().report.score === 91);

  section('生成流程 · 取消');

  alerts.length = 0;
  const toastsBeforeCancel = toasts.length;
  confirmAnswer = false;
  nextResult = { startupSteps: clone(startupSteps), loopSteps: clone(loopSteps), report: fullReport };
  await AppRoster.generateRotation();

  check('取消时保留原轴',
    JSON.stringify(timeline.getStartupSteps()) === beforeStartup &&
    JSON.stringify(timeline.getLoopSteps()) === beforeLoop);
  check('取消时不生成也不提示', alerts.length === 0 && toasts.length === toastsBeforeCancel);
  check('取消时保留上一次报告', RotationReport.current().report.score === 91);

  section('生成流程 · 队伍与轴变化');

  confirmAnswer = true;
  bridge.setTeam(['shorekeeper', 'camellya']);
  dom.dispatchEvent({ type: 'ww:team-changed' });
  check('队伍更换后报告标记过期', RotationReport.current().stale === true);

  bridge.setTeam(['shorekeeper', 'sanhua']);
  dom.dispatchEvent({ type: 'ww:team-changed' });
  check('队伍换回后恢复', RotationReport.current().stale === false);

  timeline.segments.loop.push(skill('sanhua', 'echo'));
  timeline.emit();
  check('轴被修改后报告标记过期', RotationReport.current().stale === true);

  /* ---------- 7. 英文界面 ---------- */

  section('英文界面');

  I18n.setLang('en');
  RotationReport.render();
  const enHost = dom.getElementById('rotation-report');
  const enText = textOf(enHost);
  check('英文摘要', enText.includes('Rotation report') && enText.includes('Strategy') &&
    enText.includes('simulated'));
  check('英文分区标题', enText.includes('Appearance order') && enText.includes('Cooldown & switch check'));
  check('英文角色名与模拟声明', enText.includes('Shorekeeper') &&
    enText.includes('Durations are local simulated estimates'));
  check('英文过期标记', sectionTitles(enHost).length > 0);
  I18n.setLang('zh');

  /* ---------- 8. 布局契约与键盘可达 ---------- */

  section('布局契约与键盘可达');

  RotationReport.setExpanded(true);
  const layoutHost = dom.getElementById('rotation-report');
  const layoutBody = dom.getElementById('rotation-report-body');
  check('正文可聚焦并声明为区域（键盘能翻到底）',
    layoutBody.getAttribute('tabindex') === '0' && layoutBody.getAttribute('role') === 'region' &&
    !!layoutBody.getAttribute('aria-label'));
  check('面板暴露展开状态', layoutHost.dataset.expanded === 'true' && RotationReport.isExpanded() === true);
  layoutBody.dispatch('keydown', { type: 'keydown', key: 'Escape' });
  eq('正文内按 Esc 也能收起',
    [dom.getElementById('rotation-report').dataset.expanded,
      dom.getElementById('rotation-report-body').hidden], ['false', true]);

  const css = fs.readFileSync(path.join(ROOT, 'css', 'rotation-report.css'), 'utf8');
  const outerRule = cssRule(css, '.rot-report');
  const headRule = cssRule(css, '.rot-report-head');
  const bodyRule = cssRule(css, '.rot-report-body');
  check('外层是纵向 flex 且保留裁切',
    /display:\s*flex/.test(outerRule) && /flex-direction:\s*column/.test(outerRule) &&
    /overflow:\s*hidden/.test(outerRule) && /min-height:\s*0/.test(outerRule));
  check('外层有高度上限，正文不会顶掉时间轴', /max-height:/.test(outerRule));
  check('摘要头不参与压缩', /flex:\s*0 0 auto/.test(headRule));
  check('正文占剩余空间并自行滚动',
    /flex:\s*1 1 auto/.test(bodyRule) && /min-height:\s*0/.test(bodyRule) &&
    /overflow-y:\s*auto/.test(bodyRule));
  check('正文不再自带高度上限（避免与外层高度不一致）', !/max-height/.test(bodyRule));
  check('折叠与隐藏仍然生效',
    css.includes('.rot-report[hidden] { display: none; }') &&
    css.includes('.rot-report-body[hidden] { display: none; }'));

  /* ---------- 汇总 ---------- */

  console.log('\n' + '-'.repeat(56));
  console.log(`rotation-report 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
  }
  console.log('-'.repeat(56));
  process.exit(fail ? 1 : 0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
