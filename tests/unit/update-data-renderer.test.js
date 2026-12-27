#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 1.1.0 U4 渲染层恢复 / 持续同步 / 写入钩子
 *
 * 用内存中的合成 localStorage 与真实桌面门面（临时目录）联调：
 *   端口变化恢复、首次迁移待处理、冲突不覆盖、损坏阻止回写、
 *   切队后立即退出落盘、合法清空、存储写入钩子。
 * 运行: node tests/unit/update-data-renderer.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..');
const { createDataGuard } = require(path.join(ROOT, 'desktop', 'update-data', 'index.js'));
const TeamAxis = require(path.join(ROOT, 'js', 'team-axis.js'));
const UD_PATH = path.join(ROOT, 'js', 'update-data.js');
const STORAGE_PATH = path.join(ROOT, 'js', 'storage.js');
const APP_TEAMS_PATH = path.join(ROOT, 'js', 'app-teams.js');

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('  \u2713 ' + name); }
  else { fail += 1; console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : '')); }
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}
function section(title) { console.log('\n' + title); }
const tempDirs = [];
function makeTemp(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-u4-rd-' + (name || 'case') + '-'));
  tempDirs.push(dir);
  return dir;
}
function cleanup() {
  tempDirs.forEach(dir => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* 忽略 */ } });
}
function tick() { return new Promise(resolve => setTimeout(resolve, 15)); }

function makeFakeStorage(initial) {
  const map = new Map(Object.entries(initial || {}).map(([k, v]) => [String(k), String(v)]));
  return {
    map,
    getItem(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(String(key)); },
    clear() { map.clear(); },
    key(index) { return Array.from(map.keys())[index] || null; },
    get length() { return map.size; }
  };
}
function makeWindow(extra) {
  const listeners = {};
  const win = {
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    dispatch(type) { (listeners[type] || []).forEach(fn => fn()); },
    listeners
  };
  return Object.assign(win, extra || {});
}
// 每次加载都得到独立的 UpdateData 实例，模拟不同端口窗口或重启
function loadUpdateData(storage, win) {
  global.localStorage = storage;
  global.window = win || makeWindow();
  delete require.cache[require.resolve(UD_PATH)];
  return require(UD_PATH);
}
function makeBridge(guard) {
  return {
    bootstrap: payload => guard.bootstrap(payload),
    sync: payload => guard.sync(payload),
    ackHydrate: () => guard.ackHydrate(),
    flush: () => guard.flush(),
    status: () => guard.status(),
    inventory: () => guard.inventory(),
    clearPendingUpgrade: () => guard.clearUpgradePending(),
    resolveConflict: payload => guard.resolveConflict(payload),
    listBackups: () => guard.listBackups(),
    verifyBackup: id => guard.verifyBackup(id),
    createBackup: payload => guard.createBackup(payload),
    restoreBackup: (id, opts) => guard.restoreBackup(id, opts)
  };
}
function loadStorageModule(storage) {
  const ctx = vm.createContext({ localStorage: storage, console, JSON, Date, Math, Object, Array, Number, String, Boolean });
  vm.runInContext(fs.readFileSync(STORAGE_PATH, 'utf8') + '\n;globalThis.__Storage = Storage;', ctx);
  return ctx.__Storage;
}
function snapshotStorage(storage, whitelist) {
  const out = {};
  whitelist.forEach(key => {
    const value = storage.getItem(key);
    if (typeof value === 'string') out[key] = value;
  });
  return out;
}
function sortKeys(obj) {
  const out = {};
  Object.keys(obj).sort().forEach(key => { out[key] = obj[key]; });
  return out;
}

const teamsA = {
  teams: [
    { id: 'team-a', name: '队伍甲', members: ['c1', 'c2', 'c3'] },
    { id: 'team-b', name: '队伍乙', members: ['c4', 'c5', null] }
  ],
  activeId: 'team-b'
};
const axesA = {
  'team-a': { startupSteps: [{ id: 'a1', charId: 'c1', time: 0.5 }], loopSteps: [], settings: null, variables: {}, conditions: [], loopCount: 0 },
  'team-b': { startupSteps: [], loopSteps: [{ id: 'b1', charId: 'c4', time: 1.5 }], settings: { loop: true }, variables: { x: 1 }, conditions: [], loopCount: 2 }
};
const draftA = {
  startupSteps: [{ id: 'd1', charId: 'c4', time: 0.3 }],
  loopSteps: [{ id: 'd2', charId: 'c5', time: 2.2 }],
  team: ['c4', 'c5', null], teamId: 'team-b', loop: true,
  settings: { targetLen: 25 }, variables: {}, conditions: [], loopCount: 1
};
const legacyStorageInit = {
  wuthering_axis_teams_v1: JSON.stringify(teamsA),
  wuthering_axis_team_axes_v1: JSON.stringify(axesA),
  wuthering_axis_draft_v1: JSON.stringify(draftA),
  wuthering_axis_lib_v1: JSON.stringify([{ id: 'lib-1', name: '合成轴库' }]),
  wuthering_axis_groups_v1: '{旧版损坏 JSON',
  wuthering_axis_settings_v1: JSON.stringify({ autoSave: true, theme: { bg: '#123' } }),
  wwaxis_lang: 'zh',
  wwaxis_target_length: '25',
  wwaxis_timeline_pps: '90'
};
const WHITELIST = JSON.parse(JSON.stringify(require(path.join(ROOT, 'js', 'update-data.js')).WHITELIST || []));

(async () => {
  /* ---------- 浏览器模式降级 ---------- */
  section('浏览器模式 / 未接桥降级');
  const browserStorage = makeFakeStorage({ wwaxis_lang: 'zh' });
  const udBrowser = loadUpdateData(browserStorage, makeWindow());
  const initBrowser = await udBrowser.init();
  check('无桌面桥 → unsupported', initBrowser.state === 'unsupported' && initBrowser.bridged === false);
  const bootBrowser = await udBrowser.bootstrap();
  check('bootstrap 安全跳过', bootBrowser.ok === false && bootBrowser.skipped === true && bootBrowser.action === 'unsupported');
  const flushBrowser = await udBrowser.flush();
  check('flush 安全跳过不抛错', flushBrowser.ok === true && flushBrowser.skipped === true);
  check('浏览器模式不改动 localStorage', browserStorage.getItem('wwaxis_lang') === 'zh' && browserStorage.length === 1);
  const noUpdateDataBridge = loadUpdateData(makeFakeStorage(), makeWindow({ wwDesktop: {} }));
  const initNoBridge = await noUpdateDataBridge.init({ desktop: { updateData: {} } });
  check('updateData 桥缺少必要方法 → 降级', initNoBridge.state === 'unsupported');

  /* ---------- 旧版 localStorage 首次迁移（端口 3789） ---------- */
  section('首次升级启动：旧 localStorage 业务键迁移到稳定存档');
  const dirMain = makeTemp('main');
  const installDir = path.join(dirMain, 'install');
  const lateKeysStorage = makeFakeStorage();
  lateKeysStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({ teams: [], activeId: null }));
  const lateGuard = createDataGuard({ userDataDir: path.join(dirMain, 'late'), installDir, appVersion: '1.1.0', port: 3789 });
  const udLate = loadUpdateData(lateKeysStorage, makeWindow());
  await udLate.init({ desktop: { updateData: makeBridge(lateGuard) } });
  const lateBoot = await udLate.bootstrap();
  check('旧版仅有两个键时按原样迁移', lateBoot.action === 'migrated');
  const lateArchive = JSON.parse(fs.readFileSync(path.join(dirMain, 'late', 'update-data', 'archive.json'), 'utf8'));
  eq('缺失的旧键不被补成默认值', Object.keys(lateArchive.payload.data.keys).sort(), ['wuthering_axis_teams_v1']);

  const storagePortA = makeFakeStorage(legacyStorageInit);
  const guardA = createDataGuard({ userDataDir: dirMain, installDir, appVersion: '1.1.0', port: 3789 });
  const winA = makeWindow();
  const udA = loadUpdateData(storagePortA, winA);
  const initA = await udA.init({ desktop: { updateData: makeBridge(guardA) } });
  check('桌面桥模式初始化成功', initA.bridged === true && initA.state === 'uninitialized');
  const bootA = await udA.bootstrap();
  check('首次启动迁移成功', bootA.ok === true && bootA.action === 'migrated');
  eq('渲染层写入同步标记', Boolean(storagePortA.getItem('wwaxis_update_data_sync_v1')), true);
  const markerA = JSON.parse(storagePortA.getItem('wwaxis_update_data_sync_v1'));
  check('标记记录 archiveId / revision', markerA.archiveId === bootA.archiveId && markerA.revision === 1);
  const stateReadyA = udA.getStatus();
  check('状态转换为 ready', stateReadyA.state === 'ready' && stateReadyA.archiveId === bootA.archiveId);
  const archiveDocA = JSON.parse(fs.readFileSync(path.join(dirMain, 'update-data', 'archive.json'), 'utf8'));
  eq('稳定存档包含 localStorage 全部业务键原文', sortKeys(archiveDocA.payload.data.keys), sortKeys(snapshotStorage(storagePortA, WHITELIST)));
  check('旧来源 localStorage 原数据保留', storagePortA.getItem('wuthering_axis_teams_v1') === legacyStorageInit.wuthering_axis_teams_v1);

  // 写入观察器：任意白名单键变化（含主题/语言/缩放等非 Storage 封装键）都会持续同步
  storagePortA.setItem('wwaxis_lang', 'en');
  await tick();
  await udA.flush();
  const afterLang = JSON.parse(fs.readFileSync(path.join(dirMain, 'update-data', 'archive.json'), 'utf8'));
  check('直接写白名单键自动持续同步', afterLang.payload.data.keys.wwaxis_lang === 'en' && afterLang.payload.revision === 2);
  const markerAfterLang = JSON.parse(storagePortA.getItem('wwaxis_update_data_sync_v1'));
  check('同步后代数更新', markerAfterLang.revision === 2);
  storagePortA.setItem('theme_unrelated_key', '忽略');
  await tick();
  await udA.flush();
  const afterUnrelated = JSON.parse(fs.readFileSync(path.join(dirMain, 'update-data', 'archive.json'), 'utf8'));
  check('非白名单键不触发同步也不进入存档', afterUnrelated.payload.revision === 2 &&
    afterUnrelated.payload.data.keys.theme_unrelated_key === undefined);
  udA.notifyWrite('wwaxis_target_length');
  await udA.flush();
  check('显式 notifyWrite 可触发同步', JSON.parse(fs.readFileSync(path.join(dirMain, 'update-data', 'archive.json'), 'utf8')).payload.revision === 2);

  /* ---------- 换端口恢复 + 真实 Storage / TeamAxis 读取 ---------- */
  section('端口改变：新来源恢复队伍 / 每队轴 / 草稿，切队后立即退出也能保存');
  const storagePortB = makeFakeStorage();
  const guardB = createDataGuard({ userDataDir: dirMain, installDir, appVersion: '1.1.0', port: 38411 });
  const winB = makeWindow();
  const udB = loadUpdateData(storagePortB, winB);
  await udB.init({ desktop: { updateData: makeBridge(guardB) } });
  const bootB = await udB.bootstrap();
  check('新端口空来源触发恢复', bootB.ok === true && bootB.action === 'hydrate' && bootB.force === false);
  eq('恢复后 localStorage 白名单键逐项一致', sortKeys(snapshotStorage(storagePortB, WHITELIST)), sortKeys(snapshotStorage(storagePortA, WHITELIST)));
  check('损坏 JSON 原文逐字节恢复', storagePortB.getItem('wuthering_axis_groups_v1') === '{旧版损坏 JSON');
  check('恢复后未额外写入缺失键', storagePortB.getItem('wuthering_axis_groups_v1') === '{旧版损坏 JSON' &&
    storagePortB.getItem('wwaxis_first_missing_key') === null);
  const readyB = udB.getStatus();
  check('新来源状态 ready 且已写入同步标记', readyB.state === 'ready' &&
    JSON.parse(storagePortB.getItem('wwaxis_update_data_sync_v1')).archiveId === bootB.archiveId);

  const StorageB = loadStorageModule(storagePortB);
  const restoredDraft = StorageB.getDraft();
  eq('Storage.getDraft 读到旧草稿双段步骤', [
    restoredDraft.startupSteps.length, restoredDraft.loopSteps.length, restoredDraft.teamId, restoredDraft.loopCount
  ], [1, 1, 'team-b', 1]);
  const restoredTeams = JSON.parse(storagePortB.getItem('wuthering_axis_teams_v1'));
  eq('队伍列表与活动队伍恢复', [restoredTeams.teams.length, restoredTeams.activeId, restoredTeams.teams[1].name], [2, 'team-b', '队伍乙']);
  const axesStoreB = TeamAxis.createStore(storagePortB, 'wuthering_axis_team_axes_v1');
  eq('每队独立轴恢复', [axesStoreB.get('team-a').startupSteps.length, axesStoreB.get('team-b').loopSteps.length], [1, 1]);
  eq('损坏分组的旧原文由 Storage.getGroups 回落空数组', StorageB.getGroups(), []);

  // 立即切队：saveDraft 后不做等待直接退出（pagehide / flush）
  const switchedDraft = Object.assign({}, draftA, {
    team: ['c1', 'c2', 'c3'], teamId: 'team-a',
    startupSteps: [{ id: 'sw1', charId: 'c1', time: 0.1 }], loopSteps: []
  });
  StorageB.saveDraft(switchedDraft);
  const teamsNow = JSON.parse(storagePortB.getItem('wuthering_axis_teams_v1'));
  teamsNow.activeId = 'team-a';
  storagePortB.setItem('wuthering_axis_teams_v1', JSON.stringify(teamsNow));
  axesStoreB.set('team-a', { startupSteps: [{ id: 'sw1', charId: 'c1', time: 0.1 }], loopSteps: [], settings: null });
  // 同步调用后立刻触发页面隐藏（模拟退出），不等待微任务之外的额外操作
  winB.dispatch('pagehide');
  await guardB.flush();
  await tick();
  const archiveAfterSwitch = JSON.parse(fs.readFileSync(path.join(dirMain, 'update-data', 'archive.json'), 'utf8'));
  check('切队写入在退出后已落盘到稳定存档',
    JSON.parse(archiveAfterSwitch.payload.data.keys.wuthering_axis_teams_v1).activeId === 'team-a' &&
    JSON.parse(archiveAfterSwitch.payload.data.keys.wuthering_axis_draft_v1).teamId === 'team-a' &&
    JSON.parse(archiveAfterSwitch.payload.data.keys.wuthering_axis_team_axes_v1)['team-a'].startupSteps[0].id === 'sw1');

  // 重启到另一个端口，验证切队结果仍在
  const storagePortC = makeFakeStorage();
  const guardC = createDataGuard({ userDataDir: dirMain, installDir, appVersion: '1.1.0', port: 39999 });
  const udC = loadUpdateData(storagePortC, makeWindow());
  await udC.init({ desktop: { updateData: makeBridge(guardC) } });
  const bootC = await udC.bootstrap();
  check('换端口重启恢复切队后的最新状态', bootC.action === 'hydrate' &&
    JSON.parse(storagePortC.getItem('wuthering_axis_draft_v1')).teamId === 'team-a' &&
    JSON.parse(storagePortC.getItem('wuthering_axis_teams_v1')).activeId === 'team-a' &&
    TeamAxis.createStore(storagePortC, 'wuthering_axis_team_axes_v1').get('team-a').startupSteps[0].id === 'sw1');

  // 正常清空草稿 / 真正空队伍（合法删除）
  const StorageC = loadStorageModule(storagePortC);
  StorageC.clearDraft();
  await udC.flush();
  const archiveAfterClearDraft = JSON.parse(fs.readFileSync(path.join(dirMain, 'update-data', 'archive.json'), 'utf8'));
  check('清除草稿（删除键）同步后存档不再包含草稿键',
    !Object.prototype.hasOwnProperty.call(archiveAfterClearDraft.payload.data.keys, 'wuthering_axis_draft_v1'));
  storagePortC.setItem('wuthering_axis_teams_v1', JSON.stringify({ teams: [{ id: 'empty-team', name: '空队伍', members: [null, null, null] }], activeId: 'empty-team' }));
  await udC.flush();
  const archiveEmptyTeam = JSON.parse(fs.readFileSync(path.join(dirMain, 'update-data', 'archive.json'), 'utf8'));
  check('真正空队伍按原样保存（不当作空值丢弃）',
    archiveEmptyTeam.payload.data.keys.wuthering_axis_teams_v1 === JSON.stringify({ teams: [{ id: 'empty-team', name: '空队伍', members: [null, null, null] }], activeId: 'empty-team' }));
  const storagePortD = makeFakeStorage();
  const udD = loadUpdateData(storagePortD, makeWindow());
  await udD.init({ desktop: { updateData: makeBridge(createDataGuard({ userDataDir: dirMain, installDir, appVersion: '1.1.0', port: 39998 })) } });
  const bootD = await udD.bootstrap();
  check('另一端口恢复的是合法清空后的状态，不回填旧草稿', bootD.action === 'hydrate' &&
    storagePortD.getItem('wuthering_axis_draft_v1') === null &&
    JSON.parse(storagePortD.getItem('wuthering_axis_teams_v1')).teams[0].name === '空队伍');
  check('合法清空后新来源加载草稿得到空结构', loadStorageModule(storagePortD).getDraft().startupSteps.length === 0);

  /* ---------- 首次迁移：3789 被占用且当前来源为空 ---------- */
  section('首次迁移 · 3789 被占用且当前来源为空（提示回原端口 / 从备份恢复）');
  const dirPend = makeTemp('pending');
  const guardP = createDataGuard({ userDataDir: dirPend, installDir, appVersion: '1.1.0', port: 42888 });
  const storageP = makeFakeStorage();
  const udP = loadUpdateData(storageP, makeWindow());
  await udP.init({ desktop: { updateData: makeBridge(guardP) } });
  const bootP = await udP.bootstrap();
  check('渲染层进入 migration_pending 状态', bootP.action === 'migration_pending' && udP.getStatus().state === 'migration_pending');
  const pendNotice = udP.getStatus().notice;
  check('提示包含原端口 3789 与恢复建议', pendNotice && pendNotice.code === 'migration_pending' &&
    pendNotice.message.includes('3789') && pendNotice.message.includes('备份恢复'));
  check('不向当前空来源写入任何业务键或标记', storageP.length === 0);
  const blockedFlush = await udP.flush();
  check('待迁移期间的写入不会覆盖存档', blockedFlush.skipped === true &&
    fs.readFileSync(path.join(dirPend, 'update-data', 'archive.json'), 'utf8').includes('"status": "pending"'));

  // 回到原端口：旧 localStorage 数据完成迁移
  const storageP3789 = makeFakeStorage(legacyStorageInit);
  const guardP3789 = createDataGuard({ userDataDir: dirPend, installDir, appVersion: '1.1.0', port: 3789 });
  const udP3789 = loadUpdateData(storageP3789, makeWindow());
  await udP3789.init({ desktop: { updateData: makeBridge(guardP3789) } });
  const bootP3789 = await udP3789.bootstrap();
  check('回到原端口后旧数据完成迁移', bootP3789.action === 'migrated' && udP3789.getStatus().state === 'ready');
  const guardPAgain = createDataGuard({ userDataDir: dirPend, installDir, appVersion: '1.1.0', port: 42888 });
  const udPAgain = loadUpdateData(makeFakeStorage(), makeWindow());
  await udPAgain.init({ desktop: { updateData: makeBridge(guardPAgain) } });
  const bootPAgain = await udPAgain.bootstrap();
  check('之后再从新端口启动可恢复旧数据', bootPAgain.action === 'hydrate' &&
    bootPAgain.snapshot.keys.wuthering_axis_teams_v1 === legacyStorageInit.wuthering_axis_teams_v1);

  /* ---------- 冲突：不改动本地数据 ---------- */
  section('两端冲突 · 渲染层不覆盖本地来源，按用户确认处理');
  const dirConf = makeTemp('conflict');
  const guardConfA = createDataGuard({ userDataDir: dirConf, installDir, appVersion: '1.1.0', port: 3789 });
  const storageConfA = makeFakeStorage(legacyStorageInit);
  const udConfA = loadUpdateData(storageConfA, makeWindow());
  await udConfA.init({ desktop: { updateData: makeBridge(guardConfA) } });
  await udConfA.bootstrap();

  const localKeys = Object.assign({}, legacyStorageInit, {
    wuthering_axis_teams_v1: JSON.stringify({ teams: [{ id: 'local-only', name: '本地新队伍', members: [null, null, null] }], activeId: 'local-only' }),
    wuthering_axis_draft_v1: JSON.stringify({ startupSteps: [], loopSteps: [{ id: 'local-step', charId: 'c9', time: 8.8 }], teamId: 'local-only' })
  });
  const storageConfB = makeFakeStorage(localKeys);
  const guardConfB = createDataGuard({ userDataDir: dirConf, installDir, appVersion: '1.1.0', port: 38555 });
  const udConfB = loadUpdateData(storageConfB, makeWindow());
  const conflictBridge = makeBridge(guardConfB);
  await udConfB.init({ desktop: { updateData: conflictBridge } });
  const beforeConflictLocal = snapshotStorage(storageConfB, WHITELIST);
  const beforeConflictArchive = fs.readFileSync(path.join(dirConf, 'update-data', 'archive.json'), 'utf8');
  const bootConf = await udConfB.bootstrap();
  check('冲突被识别并报告', bootConf.ok === false && bootConf.action === 'conflict' && udConfB.getStatus().state === 'conflict');
  eq('冲突时本地来源原样保留', snapshotStorage(storageConfB, WHITELIST), beforeConflictLocal);
  check('冲突时稳定存档原样保留', fs.readFileSync(path.join(dirConf, 'update-data', 'archive.json'), 'utf8') === beforeConflictArchive);
  check('冲突副本已生成', fs.readdirSync(path.join(dirConf, 'update-data', 'conflicts')).length >= 1);
  check('冲突期间 flush 不覆盖', (await udConfB.flush()).skipped === true &&
    fs.readFileSync(path.join(dirConf, 'update-data', 'archive.json'), 'utf8') === beforeConflictArchive);

  const acknowledge = conflictBridge.ackHydrate;
  conflictBridge.ackHydrate = async () => ({ ok: false, errorCode: 'write_failed' });
  const failedAck = await udConfB.resolveConflict('archive');
  check('冲突回填确认失败时不能进入就绪状态或确认升级', !failedAck.ok &&
    udConfB.getStatus().state === 'blocked' && !(await udConfB.confirmStartup()).ok);
  conflictBridge.ackHydrate = acknowledge;
  const resolveArchive = await udConfB.resolveConflict('archive');
  check('用户选择稳定存档后渲染层完成恢复', resolveArchive.ok === true && udConfB.getStatus().state === 'ready');
  eq('本地来源被恢复为稳定存档内容', sortKeys(snapshotStorage(storageConfB, WHITELIST)),
    sortKeys(JSON.parse(beforeConflictArchive).payload.data.keys));
  const afterResolveBoot = await udConfB.bootstrap();
  check('冲突处理后再次启动进入已同步状态', afterResolveBoot.ok === true && afterResolveBoot.action === 'in_sync');

  /* ---------- 损坏存档：阻止空白回写 ---------- */
  section('稳定存档损坏 · 保留原文件并阻止空白回写');
  const dirBad = makeTemp('bad');
  const guardBadOk = createDataGuard({ userDataDir: dirBad, installDir, appVersion: '1.1.0', port: 3789 });
  const storageBad = makeFakeStorage(legacyStorageInit);
  const udBadOk = loadUpdateData(storageBad, makeWindow());
  await udBadOk.init({ desktop: { updateData: makeBridge(guardBadOk) } });
  await udBadOk.bootstrap();
  const badArchivePath = path.join(dirBad, 'update-data', 'archive.json');
  fs.writeFileSync(badArchivePath, '{损坏的存档 JSON', 'utf8');
  const storageBad2 = makeFakeStorage(legacyStorageInit);
  const guardBad = createDataGuard({ userDataDir: dirBad, installDir, appVersion: '1.1.0', port: 38001 });
  const udBad = loadUpdateData(storageBad2, makeWindow());
  await udBad.init({ desktop: { updateData: makeBridge(guardBad) } });
  const beforeBadLocal = snapshotStorage(storageBad2, WHITELIST);
  const bootBad = await udBad.bootstrap();
  check('损坏存档 → 渲染层 blocked 且不改本地数据', bootBad.ok === false && bootBad.errorCode === 'archive_corrupt' &&
    udBad.getStatus().state === 'blocked' && JSON.stringify(snapshotStorage(storageBad2, WHITELIST)) === JSON.stringify(beforeBadLocal));
  storageBad2.setItem('wwaxis_lang', 'ja');
  const blockedSync = await udBad.syncNow();
  check('损坏状态下编辑不会回写存档', blockedSync.skipped === true && udBad.getStatus().state === 'blocked');
  check('损坏原文件字节保持不变', fs.readFileSync(badArchivePath, 'utf8') === '{损坏的存档 JSON');

  /* ---------- 恢复备份后的强制恢复 + 确认 ---------- */
  section('从备份恢复后首次启动强制恢复存档数据');
  const dirRestore = makeTemp('restore');
  const guardR = createDataGuard({ userDataDir: dirRestore, installDir, appVersion: '1.1.0', port: 3789 });
  const storageR = makeFakeStorage(legacyStorageInit);
  const udR = loadUpdateData(storageR, makeWindow());
  await udR.init({ desktop: { updateData: makeBridge(guardR) } });
  await udR.bootstrap();
  const backupR = await guardR.createBackup({ reason: 'manual' });
  check('准备恢复用备份', backupR.ok === true);
  // 备份后用户修改队伍与草稿并同步到稳定存档
  const changedKeys = Object.assign({}, legacyStorageInit, {
    wuthering_axis_draft_v1: JSON.stringify({ startupSteps: [], loopSteps: [{ id: 'changed', charId: 'c1', time: 4.4 }], teamId: 'team-a' })
  });
  storageR.setItem('wuthering_axis_draft_v1', changedKeys.wuthering_axis_draft_v1);
  await udR.flush();
  const changedArchive = JSON.parse(fs.readFileSync(path.join(dirRestore, 'update-data', 'archive.json'), 'utf8'));
  check('备份后变更已同步', JSON.parse(changedArchive.payload.data.keys.wuthering_axis_draft_v1).loopSteps[0].id === 'changed');
  const restoreRes = await guardR.restoreBackup(backupR.backup.id);
  check('恢复备份成功', restoreRes.ok === true && restoreRes.requiresReload === true);
  // 模拟重载窗口（同进程同来源 localStorage 仍保留恢复前的新数据与标记）
  const winRestore = makeWindow();
  const udR2 = loadUpdateData(storageR, winRestore);
  await udR2.init({ desktop: { updateData: makeBridge(guardR) } });
  const bootRestored = await udR2.bootstrap();
  check('重载后强制用备份存档覆盖当前来源', bootRestored.action === 'hydrate' && bootRestored.force === true &&
    JSON.parse(storageR.getItem('wuthering_axis_draft_v1')).loopSteps[0].id === 'd2');
  check('确认恢复已自动调用并清除 pendingHydrate',
    JSON.parse(fs.readFileSync(path.join(dirRestore, 'update-data', 'archive.json'), 'utf8')).payload.pendingHydrate === false);
  const bootRestored2 = await udR2.bootstrap();
  check('恢复确认后再次启动为已同步', bootRestored2.action === 'in_sync');
  check('渲染层标记代数与存档一致', JSON.parse(storageR.getItem('wwaxis_update_data_sync_v1')).revision === bootRestored2.revision);

  /* ---------- 待升级标记仅在健康启动后清除 ---------- */
  section('待升级标记 · 仅完成存档读取后清除');
  const dirPendClear = makeTemp('pendclear');
  const guardPC = createDataGuard({ userDataDir: dirPendClear, installDir, appVersion: '1.1.0', port: 3789 });
  const storagePC = makeFakeStorage(legacyStorageInit);
  const udPC = loadUpdateData(storagePC, makeWindow());
  await udPC.init({ desktop: { updateData: makeBridge(guardPC) } });
  await udPC.bootstrap();
  const backupPC = await guardPC.createBackup({ reason: 'pre-upgrade', targetVersion: '1.1.1' });
  await guardPC.markUpgradePending({ backupId: backupPC.backup.id, fromVersion: '1.1.0', toVersion: '1.1.1' });
  check('待升级标记已写入', (await guardPC.getPendingUpgrade()).backupId === backupPC.backup.id);
  // 健康启动 → confirmStartup 清除
  const storagePC2 = makeFakeStorage(legacyStorageInit);
  const guardPC2 = createDataGuard({ userDataDir: dirPendClear, installDir, appVersion: '1.1.0', port: 3789 });
  const udPC2 = loadUpdateData(storagePC2, makeWindow());
  await udPC2.init({ desktop: { updateData: makeBridge(guardPC2) } });
  await udPC2.bootstrap();
  const confirmOk = await udPC2.confirmStartup();
  check('新版本完成启动确认后清除待升级标记', confirmOk.ok === true && confirmOk.cleared === true &&
    (await guardPC2.getPendingUpgrade()) === null);

  // 损坏存档时 confirmStartup 不清除待升级标记
  const dirPendBad = makeTemp('pendbad');
  const guardPB0 = createDataGuard({ userDataDir: dirPendBad, installDir, appVersion: '1.1.0', port: 3789 });
  const storagePB = makeFakeStorage(legacyStorageInit);
  const udPB0 = loadUpdateData(storagePB, makeWindow());
  await udPB0.init({ desktop: { updateData: makeBridge(guardPB0) } });
  await udPB0.bootstrap();
  const backupPB = await guardPB0.createBackup({ reason: 'pre-upgrade', targetVersion: '1.1.1' });
  await guardPB0.markUpgradePending({ backupId: backupPB.backup.id, fromVersion: '1.1.0', toVersion: '1.1.1' });
  fs.writeFileSync(path.join(dirPendBad, 'update-data', 'archive.json'), 'corrupt!', 'utf8');
  const guardPB = createDataGuard({ userDataDir: dirPendBad, installDir, appVersion: '1.1.0', port: 3789 });
  const udPB = loadUpdateData(makeFakeStorage(legacyStorageInit), makeWindow());
  await udPB.init({ desktop: { updateData: makeBridge(guardPB) } });
  await udPB.bootstrap();
  const confirmBad = await udPB.confirmStartup();
  check('存档损坏时不清除待升级标记', confirmBad.ok === false && confirmBad.errorCode === 'archive_not_ready' &&
    (await guardPB.getPendingUpgrade()) !== null);

  /* ---------- 桥异常保护 ---------- */
  section('桥通信异常：不改本地数据，不抛未捕获异常');
  const storageErr = makeFakeStorage(legacyStorageInit);
  const badBridge = {
    bootstrap: () => Promise.reject(new Error('IPC broken')),
    sync: () => Promise.reject(new Error('IPC broken'))
  };
  const udErr = loadUpdateData(storageErr, makeWindow());
  await udErr.init({ bridge: badBridge });
  const bootErr = await udErr.bootstrap();
  check('bootstrap 异常安全失败', bootErr.ok === false && bootErr.errorCode === 'bridge_error' &&
    udErr.getStatus().state === 'error');
  eq('桥异常时本地数据保持原样', snapshotStorage(storageErr, WHITELIST), snapshotStorage(makeFakeStorage(legacyStorageInit), WHITELIST));
  const syncErr = await udErr.syncNow();
  check('同步异常返回失败但不抛出', syncErr.ok === false && syncErr.errorCode === 'sync_failed');

  /* ---------- 渲染层写入钩子：storage.js / team-axis.js / app-teams.js ---------- */
  section('写入钩子 · storage.js / team-axis.js / app-teams.js');
  const hookCalls = [];
  const spyUpdateData = { notifyWrite: key => hookCalls.push(key) };
  const hookStorage = makeFakeStorage();
  const storageCtx = vm.createContext({
    localStorage: hookStorage, UpdateData: spyUpdateData, console, JSON, Date, Math, Object, Array, Number, String, Boolean
  });
  vm.runInContext(fs.readFileSync(STORAGE_PATH, 'utf8') + '\n;globalThis.__Storage = Storage;', storageCtx);
  const HookStorage = storageCtx.__Storage;
  HookStorage.saveDraft({ startupSteps: [{ id: 'h1' }], loopSteps: [] });
  HookStorage.saveGroups([{ id: 'g1' }]);
  HookStorage.clearDraft();
  eq('Storage 写入 / 删除草稿与分组均通知 UpdateData', hookCalls, [
    'wuthering_axis_draft_v1', 'wuthering_axis_groups_v1', 'wuthering_axis_draft_v1'
  ]);
  hookCalls.length = 0;
  const failingStorage = {
    getItem() { return null; },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('QuotaExceededError'); }
  };
  const failingCtx = vm.createContext({
    localStorage: failingStorage, UpdateData: spyUpdateData, console, JSON, Date, Math, Object, Array, Number, String, Boolean
  });
  vm.runInContext(fs.readFileSync(STORAGE_PATH, 'utf8') + '\n;globalThis.__Storage = Storage;', failingCtx);
  check('Storage 写入失败返回 false 且不发通知', failingCtx.__Storage.saveDraft({ startupSteps: [] }) === false && hookCalls.length === 0);

  const teamAxisStorage = makeFakeStorage();
  const originalGlobalUpdateData = global.UpdateData;
  global.UpdateData = spyUpdateData;
  try {
    const store = TeamAxis.createStore(teamAxisStorage, 'wuthering_axis_team_axes_v1');
    store.set('team-x', { startupSteps: [{ id: 'x1', charId: 'c1', time: 1 }], loopSteps: [] });
    store.remove('team-x');
    eq('TeamAxis 保存 / 删除每队轴均通知 UpdateData', hookCalls, [
      'wuthering_axis_team_axes_v1', 'wuthering_axis_team_axes_v1'
    ]);
  } finally {
    global.UpdateData = originalGlobalUpdateData;
  }

  hookCalls.length = 0;
  const teamsHookStorage = makeFakeStorage({
    wuthering_axis_teams_v1: JSON.stringify({ teams: [{ id: 'team-z', name: '钩子队伍', members: ['c1', 'c2', 'c3'] }] })
  });
  const teamsCtx = vm.createContext({
    localStorage: teamsHookStorage,
    AppTeamManager: { init() {}, render() {}, bindEvents() {}, isOpen() { return false; } },
    TeamAxis: {
      createStore: () => ({
        get: () => TeamAxis.empty(), loadAll: () => ({}), saveAll: () => true,
        set: () => true, remove: () => true, clear: () => true
      })
    },
    UpdateData: spyUpdateData,
    console, JSON, Date, Math, Object, Array, Number, String, Boolean
  });
  vm.runInContext(fs.readFileSync(APP_TEAMS_PATH, 'utf8') + '\n;globalThis.__AppTeams = AppTeams;', teamsCtx);
  teamsCtx.__AppTeams.init({ els: {}, openModal() {}, closeModal() {}, toast() {} });
  teamsCtx.__AppTeams.restoreActive(['c1', 'c2', 'c3']);
  check('AppTeams.restoreActive 旧版补写 activeId 并通知 UpdateData',
    hookCalls.includes('wuthering_axis_teams_v1') &&
    JSON.parse(teamsHookStorage.getItem('wuthering_axis_teams_v1')).activeId === 'team-z' &&
    teamsCtx.__AppTeams.getActiveTeamId() === 'team-z');

  cleanup();
  console.log('\n' + '-'.repeat(56));
  console.log(`渲染层恢复单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch(err => {
  cleanup();
  console.error('测试异常:', err);
  process.exit(1);
});
