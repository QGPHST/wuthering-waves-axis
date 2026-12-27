#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 1.1.0 U4 稳定存档 / 旧数据迁移 / 冲突保护
 *
 * 只使用临时目录与合成数据，不读取真实用户存档或个人样例。
 * 运行: node tests/unit/update-data-archive.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { createDataGuard } = require(path.join(ROOT, 'desktop', 'update-data', 'index.js'));
const constants = require(path.join(ROOT, 'desktop', 'update-data', 'constants.js'));
const { normalizeSnapshot, hashSnapshot } = require(path.join(ROOT, 'desktop', 'update-data', 'util.js'));
const { validateArchiveDocument, computeChecksum } = require(path.join(ROOT, 'desktop', 'update-data', 'archive-schema.js'));
const UpdateData = require(path.join(ROOT, 'js', 'update-data.js'));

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-u4-' + (name || 'case') + '-'));
  tempDirs.push(dir);
  return dir;
}
function cleanup() {
  tempDirs.forEach(dir => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* 忽略 */ } });
}
function snap(keys) {
  const out = {};
  Object.keys(keys).forEach(key => { out[key] = typeof keys[key] === 'string' ? keys[key] : JSON.stringify(keys[key]); });
  return { format: 'wwaxis-local-snapshot', keys: out };
}
const MARKER_KEY = constants.STORAGE_MARKER_KEY;
function readArchiveDoc(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function makeFaultyFs(overrides) {
  const wrapped = Object.create(fs);
  Object.keys(overrides).forEach(key => { wrapped[key] = overrides[key]; });
  return wrapped;
}

(async () => {
  /* ---------- 白名单一致性 ---------- */
  section('业务键白名单与渲染层一致');
  eq('桌面端与 js/update-data.js 白名单逐项一致', UpdateData.WHITELIST, constants.STORAGE_KEYS);
  check('白名单共 15 个业务键', constants.STORAGE_KEYS.length === 15);
  check('同步内部标记键不在业务白名单中', !constants.STORAGE_KEY_SET.has(MARKER_KEY));
  check('每个白名单键都有中文说明', constants.STORAGE_KEYS.every(key => typeof constants.KEY_LABELS[key] === 'string'));

  /* ---------- 合成旧版数据 ---------- */
  const teamsA = {
    teams: [
      { id: 'team-a', name: '队伍甲', members: ['char-01', null, 'char-03'] },
      { id: 'team-b', name: '队伍乙', members: ['char-07', 'char-08', null] }
    ],
    activeId: 'team-b'
  };
  const axesA = {
    'team-a': { startupSteps: [{ id: 's1', charId: 'char-01', time: 0.5 }], loopSteps: [{ id: 'l1', charId: 'char-03', time: 1.2 }], settings: { loop: true }, variables: { atk: 2500 }, conditions: [], loopCount: 2 },
    'team-b': { startupSteps: [], loopSteps: [{ id: 'l2', charId: 'char-07', time: 2.5 }], settings: null, variables: {}, conditions: [], loopCount: 1 }
  };
  const draftA = {
    startupSteps: [{ id: 'd1', charId: 'char-01', time: 0.2 }],
    loopSteps: [{ id: 'd2', charId: 'char-07', time: 3.1 }],
    team: ['char-07', 'char-08', null], teamId: 'team-b', loop: true,
    settings: { targetLen: 25 }, variables: { buff: 12 }, conditions: [], loopCount: 3
  };
  const legacyKeys = {
    wuthering_axis_teams_v1: teamsA,
    wuthering_axis_team_axes_v1: axesA,
    wuthering_axis_draft_v1: draftA,
    wuthering_axis_lib_v1: [{ id: 'axis_1', name: '合成轴 1', steps: [] }],
    wuthering_axis_groups_v1: '{旧版损坏 JSON 原文', // 原文必须逐字节保留
    wuthering_axis_settings_v1: { autoSave: true, theme: { preset: 'custom', accent: '#3a7bd5' } },
    wwaxis_lang: 'zh',
    wwaxis_target_length: '25',
    wwaxis_timeline_pps: '80',
    wwaxis_editor_layout: 'split',
    wwaxis_editor_sidebar_w: '300',
    wwaxis_editor_inspector_w: '320',
    wwaxis_settings_collapsed_v1: '["a","b"]',
    wwaxis_gpu_mode: 'software',
    'wwaxis-first-run-v1': '1'
  };
  const legacySnapshot = snap(legacyKeys);

  /* ---------- 首次迁移 ---------- */
  section('首次升级迁移（端口 3789 · 旧 localStorage 数据）');
  const dir1 = makeTemp('migrate');
  const installDir = path.join(path.dirname(dir1), 'fake-install');
  const guardA = createDataGuard({ userDataDir: dir1, installDir, appVersion: '1.1.0', port: 3789 });
  const bootA = await guardA.bootstrap({ snapshot: legacySnapshot, marker: null });
  check('首次启动执行迁移', bootA.ok === true && bootA.action === 'migrated');
  check('返回同步标记', !!bootA.marker && bootA.marker.archiveId === bootA.archiveId && bootA.marker.revision === 1);
  const archivePath = path.join(dir1, 'update-data', 'archive.json');
  check('稳定存档写入 userData/update-data/archive.json', fs.existsSync(archivePath));
  const docA = readArchiveDoc(archivePath);
  const validA = validateArchiveDocument(docA);
  check('稳定存档信封 / 校验和 / 白名单校验通过', validA.ok === true, validA.error);
  eq('15 个业务键原文逐字节迁移', docA.payload.data.keys, normalizeSnapshot(legacySnapshot).keys);
  check('损坏 JSON 原文保持原样', docA.payload.data.keys.wuthering_axis_groups_v1 === legacyKeys.wuthering_axis_groups_v1);
  eq('存档记录旧来源与来源版本', [docA.payload.legacyOrigin, docA.payload.appVersion], ['http://127.0.0.1:3789', '1.1.0']);
  check('迁移状态为完成', docA.payload.migration.status === 'complete');
  check('首次迁移不改写旧来源（旧数据仍留在 localStorage）', legacySnapshot.keys.wuthering_axis_teams_v1 === JSON.stringify(teamsA));

  const bootA2 = await guardA.bootstrap({ snapshot: legacySnapshot, marker: bootA.marker });
  check('再次启动同来源判定已同步', bootA2.action === 'in_sync' && bootA2.revision === 1);
  const bootA3 = await guardA.bootstrap({ snapshot: legacySnapshot, marker: null });
  check('丢失同步标记但内容一致 → 幂等认领，不重写', bootA3.action === 'adopted' && bootA3.revision === 1 && readArchiveDoc(archivePath).payload.revision === 1);

  /* ---------- 合法变更 / 合法清空 ---------- */
  section('持续同步 · 合法清空与真正空队');
  const teamsUpdated = { teams: teamsA.teams.concat([{ id: 'team-c', name: '队伍丙', members: ['char-09', null, null] }]), activeId: 'team-c' };
  const snapshot2 = snap(Object.assign({}, legacyKeys, { wuthering_axis_teams_v1: teamsUpdated }));
  const sync2 = await guardA.sync({ snapshot: snapshot2, marker: bootA.marker });
  check('同来源继续写入成功', sync2.ok === true && sync2.updated === true && sync2.revision === 2);
  check('内容哈希与存档一致', hashSnapshot(snapshot2) === hashSnapshot(readArchiveDoc(archivePath).payload.data));

  const clearedKeys = Object.assign({}, legacyKeys, {
    wuthering_axis_teams_v1: { teams: [], activeId: null },
    wuthering_axis_team_axes_v1: {}
  });
  delete clearedKeys.wuthering_axis_draft_v1; // 用户清除草稿
  const clearedSnapshot = snap(clearedKeys);
  const syncClear = await guardA.sync({ snapshot: clearedSnapshot, marker: sync2.marker });
  check('合法清空 + 删除草稿键可同步', syncClear.ok === true && syncClear.revision === 3);
  const docClear = readArchiveDoc(archivePath);
  check('被删除的草稿键不写入存档', !Object.prototype.hasOwnProperty.call(docClear.payload.data.keys, 'wuthering_axis_draft_v1'));
  check('真正空队伍（teams: []）按原文保存', docClear.payload.data.keys.wuthering_axis_teams_v1 === JSON.stringify({ teams: [], activeId: null }));
  const bootCleared = await guardA.bootstrap({ snapshot: clearedSnapshot, marker: syncClear.marker });
  check('清空后再次启动不会把旧草稿恢复回来', bootCleared.action === 'in_sync');

  /* ---------- 换端口恢复 ---------- */
  section('端口改变后从稳定存档恢复');
  // 先切到有新数据的版本，模拟换端口前最后一次保存
  const finalKeys = Object.assign({}, legacyKeys, { wuthering_axis_teams_v1: teamsUpdated, wwaxis_target_length: '30' });
  const finalSnapshot = snap(finalKeys);
  const syncBeforePortChange = await guardA.sync({ snapshot: finalSnapshot, marker: syncClear.marker });
  check('换端口前保存成功', syncBeforePortChange.ok === true && syncBeforePortChange.revision === 4);
  const dir1BytesBefore = fs.readFileSync(archivePath, 'utf8');

  const guardPortB = createDataGuard({ userDataDir: dir1, installDir, appVersion: '1.1.0', port: 39417 });
  const bootB = await guardPortB.bootstrap({ snapshot: snap({}), marker: null });
  check('新端口空来源 → 恢复稳定存档', bootB.ok === true && bootB.action === 'hydrate' && bootB.force === false);
  eq('恢复内容与原数据逐项一致', bootB.snapshot.keys, normalizeSnapshot(finalSnapshot).keys);
  check('恢复不改写稳定存档文件', fs.readFileSync(archivePath, 'utf8') === dir1BytesBefore);
  const bootB2 = await guardPortB.bootstrap({
    snapshot: bootB.snapshot, marker: { archiveId: bootB.archiveId, revision: bootB.revision }
  });
  check('恢复后同来源已同步', bootB2.action === 'in_sync');
  const syncB = await guardPortB.sync({
    snapshot: snap({ wuthering_axis_teams_v1: teamsUpdated, wuthering_axis_draft_v1: draftA }),
    marker: { archiveId: bootB.archiveId, revision: bootB.revision }
  });
  check('新端口恢复后可继续同步', syncB.ok === true && syncB.revision === 5);

  /* ---------- 首次迁移遇到原端口被占用、当前来源为空 ---------- */
  section('首次迁移 · 3789 被占用且当前来源为空');
  const dirPending = makeTemp('pending');
  const guardPending = createDataGuard({ userDataDir: dirPending, installDir, appVersion: '1.1.0', port: 42111 });
  const pendingBoot = await guardPending.bootstrap({ snapshot: snap({}), marker: null });
  check('标记迁移尚未完成', pendingBoot.ok === true && pendingBoot.action === 'migration_pending');
  eq('提示原端口 3789', pendingBoot.migration, { pendingOrigin: 'http://127.0.0.1:3789', pendingPort: 3789 });
  const pendingFile = path.join(dirPending, 'update-data', 'archive.json');
  const pendingDoc = readArchiveDoc(pendingFile);
  eq('待迁移存档不写入伪造数据', pendingDoc.payload.data.keys, {});
  const pendingBytes = fs.readFileSync(pendingFile, 'utf8');
  const blockedSync = await guardPending.sync({ snapshot: snap({ wuthering_axis_draft_v1: draftA }), marker: null });
  check('待迁移期间阻止写入（不产生空白回写）', blockedSync.ok === false && blockedSync.errorCode === 'migration_pending');
  check('待迁移存档文件未被改写', fs.readFileSync(pendingFile, 'utf8') === pendingBytes);
  check('status 报告迁移未完成', (await guardPending.status()).migrationPending === true);

  const guardBack3789 = createDataGuard({ userDataDir: dirPending, installDir, appVersion: '1.1.0', port: 3789 });
  const backBoot = await guardBack3789.bootstrap({ snapshot: legacySnapshot, marker: null });
  check('回到原端口后完成迁移', backBoot.ok === true && backBoot.action === 'migrated');
  eq('旧来源数据完整进入稳定存档', readArchiveDoc(pendingFile).payload.data.keys, normalizeSnapshot(legacySnapshot).keys);
  check('记录旧来源已完成迁移', readArchiveDoc(pendingFile).payload.migration.completedOrigins.includes('http://127.0.0.1:3789'));
  const pendingNow = await guardPending.bootstrap({ snapshot: snap({}), marker: null });
  check('新端口随后可正常恢复', pendingNow.action === 'hydrate' && pendingNow.snapshot.keys.wuthering_axis_teams_v1 === legacySnapshot.keys.wuthering_axis_teams_v1);

  const dirPendingEmpty = makeTemp('pending-empty');
  const guardPE = createDataGuard({ userDataDir: dirPendingEmpty, installDir, appVersion: '1.1.0', port: 42112 });
  await guardPE.bootstrap({ snapshot: snap({}), marker: null });
  const guardPE3789 = createDataGuard({ userDataDir: dirPendingEmpty, installDir, appVersion: '1.1.0', port: 3789 });
  const completedEmpty = await guardPE3789.bootstrap({ snapshot: snap({}), marker: null });
  check('原端口确实无历史数据时完成空迁移', completedEmpty.action === 'migration_completed_empty' && completedEmpty.ok === true);
  check('空迁移后存档状态为 complete', readArchiveDoc(path.join(dirPendingEmpty, 'update-data', 'archive.json')).payload.migration.status === 'complete');

  /* ---------- 冲突保护 ---------- */
  section('两端冲突 · 保留双方副本、绝不静默覆盖');
  const dirConflict = makeTemp('conflict');
  const guardC1 = createDataGuard({ userDataDir: dirConflict, installDir, appVersion: '1.1.0', port: 3789 });
  const c1 = await guardC1.bootstrap({ snapshot: legacySnapshot, marker: null });
  const conflictArchiveFile = path.join(dirConflict, 'update-data', 'archive.json');
  const archiveBeforeConflict = fs.readFileSync(conflictArchiveFile, 'utf8');
  const otherKeys = Object.assign({}, legacyKeys, {
    wuthering_axis_teams_v1: { teams: [{ id: 'team-x', name: '另一来源队伍', members: [null, null, null] }], activeId: 'team-x' },
    wuthering_axis_draft_v1: { startupSteps: [], loopSteps: [{ id: 'other', charId: 'char-02', time: 9.9 }] }
  });
  const otherSnapshot = snap(otherKeys);
  const conflictBoot = await guardC1.bootstrap({ snapshot: otherSnapshot, marker: null });
  check('无同步血缘且内容不同 → 判定冲突', conflictBoot.ok === false && conflictBoot.action === 'conflict' && conflictBoot.errorCode === 'origin_archive_conflict');
  check('冲突时稳定存档原样保留', fs.readFileSync(conflictArchiveFile, 'utf8') === archiveBeforeConflict);
  const conflictDir = path.join(dirConflict, 'update-data', 'conflicts');
  const conflictFiles = fs.readdirSync(conflictDir);
  check('生成冲突副本文件', conflictFiles.length === 1 && conflictFiles[0].endsWith('.json'));
  const conflictDoc = JSON.parse(fs.readFileSync(path.join(conflictDir, conflictFiles[0]), 'utf8'));
  check('冲突副本校验和有效', conflictDoc.checksum === computeChecksum(conflictDoc.payload));
  eq('冲突副本同时保留来源快照和存档快照', [
    hashSnapshot(conflictDoc.payload.originSnapshot), hashSnapshot(conflictDoc.payload.archiveSnapshot)
  ], [hashSnapshot(otherSnapshot), hashSnapshot(legacySnapshot)]);
  const conflictAgain = await guardC1.bootstrap({ snapshot: otherSnapshot, marker: null });
  check('重复冲突不重复写副本', conflictAgain.conflict && conflictAgain.conflict.id === conflictBoot.conflict.id && fs.readdirSync(conflictDir).length === 1);
  const conflictSync = await guardC1.sync({ snapshot: otherSnapshot, marker: null });
  check('同步入口也拒绝无血缘覆盖', conflictSync.ok === false && conflictSync.errorCode === 'origin_archive_conflict');
  check('同步冲突后存档仍未被覆盖', fs.readFileSync(conflictArchiveFile, 'utf8') === archiveBeforeConflict);

  const resolvedArchive = await guardC1.resolveConflict({ choice: 'archive' });
  check('选择稳定存档：返回存档快照与当前代数', resolvedArchive.ok === true && hashSnapshot(resolvedArchive.snapshot) === hashSnapshot(legacySnapshot));
  const resolvedOrigin = await guardC1.resolveConflict({ choice: 'origin', snapshot: otherSnapshot });
  check('选择当前来源：写入新代数并保留旧副本', resolvedOrigin.ok === true && resolvedOrigin.revision === 2);
  eq('选择当前来源后存档内容来自来源', hashSnapshot(readArchiveDoc(conflictArchiveFile).payload.data), hashSnapshot(otherSnapshot));
  check('冲突副本仍保留原存档内容', fs.readdirSync(conflictDir).length === 1);

  // 同一来源在旧代数上继续修改（例如同步请求丢失后）
  const staleMarkerBoot = await guardC1.bootstrap({
    snapshot: snap(Object.assign({}, otherKeys, { wwaxis_lang: 'en' })),
    marker: { archiveId: c1.archiveId, revision: 1 }
  });
  check('同步标记落后且内容分歧 → 冲突而非覆盖', staleMarkerBoot.action === 'conflict' && staleMarkerBoot.ok === false);

  /* ---------- OK 分支：同来源在已同步代数上由 bootstrap 发现差异 ---------- */
  const dirPush = makeTemp('push');
  const guardP = createDataGuard({ userDataDir: dirPush, installDir, appVersion: '1.1.0', port: 3789 });
  const p1 = await guardP.bootstrap({ snapshot: legacySnapshot, marker: null });
  const p2 = await guardP.bootstrap({
    snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'ja' })),
    marker: p1.marker
  });
  check('同一来源在已同步代数上的离线修改自动合并', p2.ok === true && p2.action === 'updated_from_origin' && p2.revision === 2);

  /* ---------- 损坏 / 未知版本 / 读取失败 ---------- */
  section('存档损坏 / 未知版本 / 读取失败：保留原文件并阻止回写');
  const dirBad = makeTemp('bad');
  const guardBad = createDataGuard({ userDataDir: dirBad, installDir, appVersion: '1.1.0', port: 3789 });
  await guardBad.bootstrap({ snapshot: legacySnapshot, marker: null });
  const badFile = path.join(dirBad, 'update-data', 'archive.json');
  const goodText = fs.readFileSync(badFile, 'utf8');

  fs.writeFileSync(badFile, '{这不是合法 JSON', 'utf8');
  const corruptBoot = await guardBad.bootstrap({ snapshot: snap({}), marker: null });
  check('损坏 JSON → blocked archive_corrupt', corruptBoot.ok === false && corruptBoot.errorCode === 'archive_corrupt');
  const corruptSync = await guardBad.sync({ snapshot: snap({ wuthering_axis_draft_v1: draftA }), marker: null });
  check('损坏时阻止任何回写', corruptSync.ok === false && corruptSync.errorCode === 'archive_corrupt');
  check('损坏原文件字节未被触碰', fs.readFileSync(badFile, 'utf8') === '{这不是合法 JSON');

  const tampered = JSON.parse(goodText);
  tampered.payload.data.keys.wwaxis_lang = 'en';
  fs.writeFileSync(badFile, JSON.stringify(tampered, null, 2), 'utf8');
  const checksumBoot = await guardBad.bootstrap({ snapshot: snap({}), marker: null });
  check('校验和不匹配 → archive_corrupt', checksumBoot.ok === false && checksumBoot.errorCode === 'archive_corrupt');
  check('校验失败原文件未覆盖', fs.readFileSync(badFile, 'utf8') === JSON.stringify(tampered, null, 2));

  const future = JSON.parse(goodText);
  future.version = 2;
  fs.writeFileSync(badFile, JSON.stringify(future, null, 2), 'utf8');
  const futureBytes = fs.readFileSync(badFile, 'utf8');
  const futureBoot = await guardBad.bootstrap({ snapshot: legacySnapshot, marker: null });
  check('未知高版本 → archive_unknown_version', futureBoot.ok === false && futureBoot.errorCode === 'archive_unknown_version');
  const futureSync = await guardBad.sync({ snapshot: legacySnapshot, marker: null });
  check('未知版本阻止回写', futureSync.ok === false && futureSync.errorCode === 'archive_unknown_version');
  check('未知版本文件原样保留', fs.readFileSync(badFile, 'utf8') === futureBytes);

  // 恢复成合法文件后，可正常使用
  fs.writeFileSync(badFile, goodText, 'utf8');
  const recoveredBoot = await guardBad.bootstrap({ snapshot: legacySnapshot, marker: null });
  check('原文件恢复合法后不再处于锁定状态', recoveredBoot.ok === true && recoveredBoot.action === 'adopted');

  // 严格校验：白名单之外键 + 重算校验和仍被拒绝
  const extra = JSON.parse(goodText);
  extra.payload.data.keys.evil_key = 'x';
  extra.checksum = computeChecksum(extra.payload);
  fs.writeFileSync(badFile, JSON.stringify(extra, null, 2), 'utf8');
  check('白名单之外的数据键 → archive_corrupt', (await guardBad.status()).archive.status === 'corrupt');
  fs.writeFileSync(badFile, goodText, 'utf8');

  // 读取失败（EACCES）
  const unreadableFs = makeFaultyFs({
    readFileSync(file, ...args) {
      if (String(file).endsWith('archive.json')) {
        const err = new Error('EACCES: permission denied');
        err.code = 'EACCES';
        throw err;
      }
      return fs.readFileSync(file, ...args);
    }
  });
  const guardUnreadable = createDataGuard({
    userDataDir: dirBad, installDir, appVersion: '1.1.0', port: 3789, fs: unreadableFs
  });
  const unreadableBoot = await guardUnreadable.bootstrap({ snapshot: legacySnapshot, marker: null });
  check('读取失败 → archive_unreadable 且阻止回写', unreadableBoot.ok === false && unreadableBoot.errorCode === 'archive_unreadable');
  check('读取失败时原文件仍保留', fs.existsSync(badFile) && fs.readFileSync(badFile, 'utf8') === goodText);

  /* ---------- 非法快照 ---------- */
  section('非法快照拒绝');
  const dirInvalid = makeTemp('invalid');
  const guardInv = createDataGuard({ userDataDir: dirInvalid, installDir, appVersion: '1.1.0', port: 3789 });
  const invBoot = await guardInv.bootstrap({ snapshot: { keys: { wwaxis_lang: 123 } }, marker: null });
  check('非字符串值 → snapshot_invalid', invBoot.ok === false && invBoot.errorCode === 'snapshot_invalid_value');
  check('非法快照不创建存档文件', !fs.existsSync(path.join(dirInvalid, 'update-data', 'archive.json')));
  const huge = { keys: { wwaxis_lang: 'x'.repeat(constants.LIMITS.maxKeyBytes + 1) } };
  const hugeBoot = await guardInv.bootstrap({ snapshot: huge, marker: null });
  check('单键超限 → snapshot_too_large', hugeBoot.ok === false && hugeBoot.errorCode === 'snapshot_too_large');

  /* ---------- 并发保存与队列 ---------- */
  section('并发保存串行化 · flush 等待最后一次写入');
  const dirCon = makeTemp('concurrent');
  const guardCon = createDataGuard({ userDataDir: dirCon, installDir, appVersion: '1.1.0', port: 3789 });
  const con0 = await guardCon.bootstrap({ snapshot: legacySnapshot, marker: null });
  const p1Con = guardCon.sync({ snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'en' })), marker: con0.marker });
  const p2Con = guardCon.sync({ snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'ja' })), marker: { archiveId: con0.archiveId, revision: 2 } });
  const p3Con = guardCon.sync({ snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'ko' })), marker: { archiveId: con0.archiveId, revision: 3 } });
  const resultsCon = await Promise.all([p1Con, p2Con, p3Con]);
  check('三个并发保存按顺序全部成功', resultsCon.every(r => r.ok === true && r.updated === true));
  eq('代数依次递增', resultsCon.map(r => r.revision), [2, 3, 4]);
  const conDoc = readArchiveDoc(path.join(dirCon, 'update-data', 'archive.json'));
  check('最终存档为最后一次保存的内容', conDoc.payload.data.keys.wwaxis_lang === 'ko' && conDoc.payload.revision === 4);
  check('并发写入后无临时文件残留', !fs.readdirSync(path.join(dirCon, 'update-data')).some(name => name.includes('.tmp-')));

  const unawaited = guardCon.sync({ snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'fr' })), marker: { archiveId: con0.archiveId, revision: 4 } });
  const flushRes = await guardCon.flush();
  await unawaited;
  check('flush 等待队列中最后一次写入完成', flushRes.ok === true && readArchiveDoc(path.join(dirCon, 'update-data', 'archive.json')).payload.revision === 5);

  /* ---------- 原子写入失败不破坏原存档 ---------- */
  section('原子写入失败 · 原存档完好且可重试');
  const dirFault = makeTemp('fault');
  const guardFault0 = createDataGuard({ userDataDir: dirFault, installDir, appVersion: '1.1.0', port: 3789 });
  const f0 = await guardFault0.bootstrap({ snapshot: legacySnapshot, marker: null });
  const faultFile = path.join(dirFault, 'update-data', 'archive.json');
  const faultBefore = fs.readFileSync(faultFile, 'utf8');
  let renameCalls = 0;
  const failRenameFs = makeFaultyFs({
    renameSync(from, to) {
      if (String(to).endsWith('archive.json')) {
        renameCalls += 1;
        if (renameCalls === 1) {
          const err = new Error('EPERM: rename blocked');
          err.code = 'EPERM';
          throw err;
        }
      }
      return fs.renameSync(from, to);
    }
  });
  const guardFault = createDataGuard({ userDataDir: dirFault, installDir, appVersion: '1.1.0', port: 3789, fs: failRenameFs });
  const faultSync = await guardFault.sync({
    snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'de' })), marker: f0.marker
  });
  check('原子替换失败返回失败', faultSync.ok === false && faultSync.errorCode === 'sync_failed');
  check('失败后原存档内容完好', fs.readFileSync(faultFile, 'utf8') === faultBefore);
  check('失败后临时文件被清理', !fs.readdirSync(path.join(dirFault, 'update-data')).some(name => name.includes('.tmp-')));
  const retrySync = await guardFault.sync({
    snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'de' })), marker: f0.marker
  });
  check('重试保存成功', retrySync.ok === true && retrySync.revision === 2);

  let writeFailOnce = true;
  const failWriteFs = makeFaultyFs({
    writeFileSync(fd, data, ...rest) {
      if (typeof fd === 'number' && writeFailOnce) {
        writeFailOnce = false;
        const err = new Error('ENOSPC: no space left on device');
        err.code = 'ENOSPC';
        throw err;
      }
      return fs.writeFileSync(fd, data, ...rest);
    }
  });
  const guardWriteFault = createDataGuard({ userDataDir: dirFault, installDir, appVersion: '1.1.0', port: 3789, fs: failWriteFs });
  const beforeSpace = fs.readFileSync(faultFile, 'utf8');
  const spaceSync = await guardWriteFault.sync({
    snapshot: snap(Object.assign({}, legacyKeys, { wwaxis_lang: 'es' })), marker: retrySync.marker
  });
  check('磁盘写入失败返回失败', spaceSync.ok === false);
  check('磁盘写入失败不破坏原存档', fs.readFileSync(faultFile, 'utf8') === beforeSpace);

  /* ---------- 中文路径 ---------- */
  section('中文路径');
  const cnRoot = path.join(makeTemp('cn'), '排轴悬浮窗 数据', '用户 存档');
  fs.mkdirSync(cnRoot, { recursive: true });
  const guardCn = createDataGuard({ userDataDir: cnRoot, installDir: path.join(cnRoot, '..', '..', '安装 目录'), appVersion: '1.1.0', port: 3789 });
  const cnBoot = await guardCn.bootstrap({ snapshot: legacySnapshot, marker: null });
  check('中文 userData 路径可迁移', cnBoot.ok === true && cnBoot.action === 'migrated');
  const cnHydrate = await createDataGuard({ userDataDir: cnRoot, appVersion: '1.1.0', port: 39999 })
    .bootstrap({ snapshot: snap({}), marker: null });
  check('中文路径换端口可恢复', cnHydrate.action === 'hydrate' && hashSnapshot(cnHydrate.snapshot) === hashSnapshot(legacySnapshot));
  check('中文路径下存档校验通过', validateArchiveDocument(readArchiveDoc(path.join(cnRoot, 'update-data', 'archive.json'))).ok === true);

  /* ---------- 状态 / 清单 / 待升级清理 ---------- */
  section('状态 · 数据清单 · 待升级标记');
  const inv = await guardA.inventory();
  check('清单列出 15 个 localStorage 键', inv.localStorageKeys.length === 15 && inv.localStorageKeys.every(item => item.key && item.label));
  check('清单列出 5 类受管文件', inv.managedFiles.length === 5);
  check('installDir 独立于 userData 时安全', inv.safety.safe === true);
  const dirRisk = makeTemp('risk');
  const userDataInInstall = path.join(dirRisk, 'app-install', 'user-data');
  const guardRisk = createDataGuard({ userDataDir: userDataInInstall, installDir: path.join(dirRisk, 'app-install'), appVersion: '1.1.0', port: 3789 });
  const riskSafety = guardRisk.checkUpgradeSafety();
  check('userData 位于安装目录内 → 报告风险', riskSafety.safe === false && riskSafety.risks.some(r => r.code === 'data_in_install_dir' && r.id === 'userData'));
  const pendingGuard = createDataGuard({ userDataDir: dirRisk, installDir: path.join(dirRisk, 'other-install'), appVersion: '1.1.0', port: 3789 });
  const earlyClear = await pendingGuard.clearUpgradePending();
  check('未完成存档读取前不能清除待升级标记', earlyClear.ok === false && earlyClear.errorCode === 'archive_not_verified');
  await pendingGuard.bootstrap({ snapshot: legacySnapshot, marker: null });
  const lateClear = await pendingGuard.clearUpgradePending();
  check('完成读取后可清除待升级标记', lateClear.ok === true);

  const st = await guardA.status();
  check('status 报告稳定存档与最新备份', st.archive.status === 'ok' && st.archive.revision === 5 && Array.isArray(st.backups));
  check('status 暴露存档/备份/冲突路径', st.paths.archive.endsWith('archive.json') && st.paths.conflicts.endsWith('conflicts'));

  /* ---------- 升级前完整流程 / 异常阻止升级 ---------- */
  section('prepareUpgrade · 备份校验后写待升级标记，异常阻止升级');
  const dirPrep = makeTemp('prepare');
  const prepGuard = createDataGuard({ userDataDir: dirPrep, installDir, appVersion: '1.1.0', port: 3789 });
  await prepGuard.bootstrap({ snapshot: legacySnapshot, marker: null });
  const prepOk = await prepGuard.prepareUpgrade({ toVersion: '1.1.1' });
  check('健康状态 → 升级前备份并写待升级标记', prepOk.ok === true &&
    prepOk.pending.backupId === prepOk.backup.id && prepOk.backup.verified === true);
  check('待升级备份通过校验', (await prepGuard.verifyBackup(prepOk.backup.id)).ok === true);
  check('待升级标记可读取', (await prepGuard.getPendingUpgrade()).toVersion === '1.1.1');
  const prepList = await prepGuard.listBackups();
  check('升级前备份受待升级标记保护', prepList[0].protectedByPending === true);

  const dirPrepBad = makeTemp('prepare-bad');
  const prepBadGuard = createDataGuard({ userDataDir: dirPrepBad, installDir, appVersion: '1.1.0', port: 3789 });
  await prepBadGuard.bootstrap({ snapshot: legacySnapshot, marker: null });
  fs.writeFileSync(path.join(dirPrepBad, 'update-data', 'archive.json'), '{bad', 'utf8');
  const prepBad = await prepBadGuard.prepareUpgrade({ toVersion: '1.1.1' });
  check('稳定存档损坏 → 阻止升级（archive_unhealthy）', prepBad.ok === false && prepBad.errorCode === 'archive_unhealthy');
  check('阻止升级时不产生备份', (await prepBadGuard.listBackups()).length === 0);

  const prepRiskGuard = createDataGuard({
    userDataDir: path.join(dirPrepBad, 'data'), installDir: dirPrepBad, appVersion: '1.1.0', port: 3789
  });
  const prepRisk = await prepRiskGuard.prepareUpgrade({ toVersion: '1.1.1' });
  check('数据目录在安装目录内 → 阻止升级（unsafe_data_dir）', prepRisk.ok === false && prepRisk.errorCode === 'unsafe_data_dir');

  cleanup();
  console.log('\n' + '-'.repeat(56));
  console.log(`稳定存档单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch(err => {
  cleanup();
  console.error('测试异常:', err);
  process.exit(1);
});