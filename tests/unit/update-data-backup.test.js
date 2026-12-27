#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 1.1.0 U4 升级前备份 / 完整性校验 / 恢复回滚
 *
 * 全程使用临时目录与合成数据；覆盖角色包 / 轴文件 / 快捷键设置 /
 * 自定义轴目录 / 最近三次保留 / 待升级保护 / 链接越界 / 恢复回滚。
 * 运行: node tests/unit/update-data-backup.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { createDataGuard } = require(path.join(ROOT, 'desktop', 'update-data', 'index.js'));
const { resolveWithin, sha256Hex } = require(path.join(ROOT, 'desktop', 'update-data', 'util.js'));
const { computeChecksum, validateArchiveDocument } = require(path.join(ROOT, 'desktop', 'update-data', 'archive-schema.js'));
const { validateManifestDocument } = require(path.join(ROOT, 'desktop', 'update-data', 'backup-verify.js'));
const { createManagedFiles } = require(path.join(ROOT, 'desktop', 'update-data', 'managed-files.js'));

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-u4-bk-' + (name || 'case') + '-'));
  tempDirs.push(dir);
  return dir;
}
function cleanup() {
  tempDirs.forEach(dir => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* 忽略 */ } });
}
function fileHash(file) { return sha256Hex(fs.readFileSync(file)); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

const snapshotS1 = {
  format: 'wwaxis-local-snapshot',
  keys: {
    wuthering_axis_teams_v1: JSON.stringify({ teams: [{ id: 't-old', name: '旧队伍', members: ['c1', 'c2', null] }], activeId: 't-old' }),
    wuthering_axis_team_axes_v1: JSON.stringify({ 't-old': { startupSteps: [{ id: 's', charId: 'c1', time: 1 }], loopSteps: [] } }),
    wuthering_axis_draft_v1: JSON.stringify({ startupSteps: [], loopSteps: [{ id: 'd', charId: 'c2', time: 2 }], teamId: 't-old' }),
    wuthering_axis_settings_v1: JSON.stringify({ autoSave: true }),
    wwaxis_lang: 'zh'
  }
};
const settingsV1 = {
  overlay: { scale: 1.1, opacity: 0.9, bg: 'rgba(0,0,0,.5)' },
  keymap: { start: 'Space', next: 'KeyN' },
  hotkey: 'Ctrl+Shift+F9',
  files: { axisDir: '' },
  theme: { bg: '#101418', accent: '#58a6ff' }
};
const storeV1 = { axes: [{ id: 'axis_old', name: '旧轴库条目', steps: [{ id: 'x', t: 1 }] }], shares: [] };
const packV1 = { id: 'user-pack-1', name: '我的角色包', characters: [{ id: 'custom-01', name: '自建角色' }] };

async function buildUserData(base, options) {
  const opts = options || {};
  const userData = path.join(base, '用户数据 测试');
  fs.mkdirSync(userData, { recursive: true });
  const installDir = path.join(base, '安装目录 测试');
  const guard = createDataGuard({ userDataDir: userData, installDir, appVersion: '1.1.0', port: 3789 });
  const boot = await guard.bootstrap({ snapshot: snapshotS1, marker: null });
  fs.writeFileSync(path.join(userData, 'overlay-settings.json'), JSON.stringify(settingsV1, null, 2), 'utf8');
  fs.mkdirSync(path.join(userData, 'data'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'data', 'store.json'), JSON.stringify(storeV1, null, 2), 'utf8');
  fs.mkdirSync(path.join(userData, 'character-packs'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'character-packs', 'my-pack.json'), JSON.stringify(packV1, null, 2), 'utf8');
  fs.writeFileSync(path.join(userData, 'character-packs', '第二角色包.json'), JSON.stringify({ id: 'pack-2', name: '中文名角色包' }), 'utf8');
  fs.mkdirSync(path.join(userData, 'character-packs', 'nested'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'character-packs', 'nested', 'skip-me.json'), '{"skip":true}', 'utf8');
  const axisDir = opts.axisDir || path.join(userData, 'axis-files');
  fs.mkdirSync(axisDir, { recursive: true });
  fs.writeFileSync(path.join(axisDir, '轴-1.wwaxis'), JSON.stringify({ format: 'wwaxis', version: 4, name: '合成轴一', startupSteps: [{ id: 'a' }] }), 'utf8');
  fs.writeFileSync(path.join(axisDir, '中文 轴.wwaxis'), JSON.stringify({ format: 'wwaxis', version: 4, name: '合成轴二', loopSteps: [{ id: 'b' }] }), 'utf8');
  fs.mkdirSync(path.join(axisDir, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(axisDir, 'nested', 'inner.wwaxis'), '{"inner":true}', 'utf8');
  return { userData, installDir, guard, boot, axisDir, archiveFile: path.join(userData, 'update-data', 'archive.json') };
}

(async () => {
  section('恢复保留窗口内最旧的一份备份');
  const oldest = await buildUserData(makeTemp('oldest'));
  const target = path.join(oldest.userData, 'overlay-settings.json');
  fs.writeFileSync(path.join(oldest.axisDir, '说明.txt'), 'unmanaged');
  const source = await oldest.guard.createBackup({ reason: 'manual' });
  eq('轴目录中的普通说明文件不影响备份', source.warnings, []);
  for (const state of [2, 3]) {
    fs.writeFileSync(target, JSON.stringify({ state }));
    await oldest.guard.createBackup({ reason: 'manual' });
  }
  const restored = await oldest.guard.restoreBackup(source.backup.id);
  check('安全备份不会在读取前淘汰恢复源', restored.ok, restored);
  eq('最旧备份的内容成功恢复', readJson(target), settingsV1);
  check('恢复前的安全副本仍可校验', (await oldest.guard.verifyBackup(restored.safetyBackupId)).ok);

  /* ---------- 受管文件清单与安全风险 ---------- */
  section('受管文件清单 · 安装目录风险');
  const base1 = makeTemp('main');
  const env1 = await buildUserData(base1);
  const inv = await env1.guard.inventory();
  check('清单包含 5 类受管文件', inv.managedFiles.length === 5);
  const packsItem = inv.managedFiles.find(item => item.id === 'packs');
  const axisItem = inv.managedFiles.find(item => item.id === 'axisFiles');
  eq('角色包只统计顶层 .json（不递归子目录）', packsItem.count, 2);
  eq('轴文件只统计顶层 .wwaxis（不递归子目录）', axisItem.count, 2);
  check('默认轴目录在 userData 内且非外部', axisItem.external === false && axisItem.custom === false);
  check('数据目录不在安装目录内 → 安全', inv.safety.safe === true && inv.safety.risks.length === 0);

  const riskyBase = makeTemp('risky');
  const riskyInstall = path.join(riskyBase, 'install');
  const riskyUserData = path.join(riskyInstall, 'user-data');
  fs.mkdirSync(riskyUserData, { recursive: true });
  fs.writeFileSync(path.join(riskyUserData, '用户原文件.txt'), 'keep-me', 'utf8');
  const riskyGuard = createDataGuard({
    userDataDir: riskyUserData, installDir: riskyInstall, appVersion: '1.1.0', port: 3789
  });
  const riskySafety = riskyGuard.checkUpgradeSafety();
  check('userData 在安装目录内 → 报告风险', riskySafety.safe === false &&
    riskySafety.risks.some(item => item.id === 'userData' && item.code === 'data_in_install_dir'));
  const riskyUpgrade = await riskyGuard.createBackup({ reason: 'pre-upgrade', targetVersion: '1.1.1' });
  check('安装目录内数据 → 阻止升级前备份', riskyUpgrade.ok === false && riskyUpgrade.errorCode === 'unsafe_data_dir');
  check('阻止升级时不产生半成品备份', !fs.existsSync(path.join(riskyUserData, 'update-data', 'backups')) ||
    fs.readdirSync(path.join(riskyUserData, 'update-data', 'backups')).length === 0);
  check('不自行搬迁用户文件（原目录与文件保持）',
    fs.readFileSync(path.join(riskyUserData, '用户原文件.txt'), 'utf8') === 'keep-me' &&
    !fs.existsSync(path.join(riskyBase, 'user-data')));

  /* ---------- 升级前完整备份 ---------- */
  section('升级前完整备份 · 重读验证 · 逐项比对');
  const backup1 = await env1.guard.createBackup({ reason: 'pre-upgrade', sourceVersion: '1.1.0', targetVersion: '1.1.1' });
  check('备份成功并完成重读验证', backup1.ok === true && backup1.backup.verified === true);
  eq('备份包含 7 个受管文件（1 存档 + 1 设置 + 1 数据 + 2 角色包 + 2 轴）', backup1.backup.fileCount, 7);
  const b1Id = backup1.backup.id;
  const b1Dir = path.join(env1.userData, 'update-data', 'backups', b1Id);
  const manifestDoc = readJson(path.join(b1Dir, 'manifest.json'));
  check('备份清单校验和与格式通过', validateManifestDocument(manifestDoc, b1Id,
    createManagedFiles({ fs, userDataDir: env1.userData, installDir: env1.installDir })).ok === true);
  eq('清单记录来源 / 目标 / 数据版本', [
    manifestDoc.payload.sourceVersion, manifestDoc.payload.targetVersion, manifestDoc.payload.dataVersion, manifestDoc.payload.reason
  ], ['1.1.0', '1.1.1', 1, 'pre-upgrade']);
  const verify1 = await env1.guard.verifyBackup(b1Id);
  check('verifyBackup 复核 7 个文件全部通过', verify1.ok === true && verify1.filesChecked === 7);
  const files = manifestDoc.payload.files;
  const findStored = predicate => files.find(predicate);
  const archiveEntry = findStored(item => item.kind === 'archive');
  const settingsEntry = findStored(item => item.kind === 'settings');
  const storeEntry = findStored(item => item.kind === 'store');
  const packEntries = files.filter(item => item.kind === 'pack');
  const axisEntries = files.filter(item => item.kind === 'axis');
  check('存档 / 设置 / 后端数据 / 角色包 / 轴均入备份', !!archiveEntry && !!settingsEntry && !!storeEntry &&
    packEntries.length === 2 && axisEntries.length === 2);
  check('快捷键与悬浮窗设置（overlay-settings.json）逐字节一致',
    fs.readFileSync(path.join(b1Dir, settingsEntry.storedAs), 'utf8') === fs.readFileSync(path.join(env1.userData, 'overlay-settings.json'), 'utf8'));
  check('后端数据 data/store.json 逐字节一致',
    fs.readFileSync(path.join(b1Dir, storeEntry.storedAs), 'utf8') === fs.readFileSync(path.join(env1.userData, 'data', 'store.json'), 'utf8'));
  check('用户角色包（含中文名）逐字节一致', packEntries.every(entry => {
    const original = path.join(env1.userData, 'character-packs', entry.relPath);
    return sha256Hex(fs.readFileSync(path.join(b1Dir, entry.storedAs))) === fileHash(original);
  }) && packEntries.some(entry => entry.relPath === '第二角色包.json'));
  check('轴文件（.wwaxis 含中文名）逐字节一致', axisEntries.every(entry => {
    const original = path.join(env1.axisDir, entry.relPath);
    return sha256Hex(fs.readFileSync(path.join(b1Dir, entry.storedAs))) === fileHash(original);
  }) && axisEntries.some(entry => entry.relPath === '中文 轴.wwaxis'));
  const archivedSnapshot = validateArchiveDocument(readJson(path.join(b1Dir, archiveEntry.storedAs)));
  check('队伍 / 每队轴 / 草稿完整进入存档备份', archivedSnapshot.ok === true &&
    archivedSnapshot.archive.data.keys.wuthering_axis_teams_v1 === snapshotS1.keys.wuthering_axis_teams_v1 &&
    archivedSnapshot.archive.data.keys.wuthering_axis_team_axes_v1 === snapshotS1.keys.wuthering_axis_team_axes_v1 &&
    archivedSnapshot.archive.data.keys.wuthering_axis_draft_v1 === snapshotS1.keys.wuthering_axis_draft_v1);
  check('备份不包含嵌套子目录文件', !files.some(item => item.relPath.includes('nested') || item.relPath === 'inner.wwaxis'));
  const list1 = await env1.guard.listBackups();
  check('listBackups 返回有效备份并按时间倒序', list1.length === 1 && list1[0].id === b1Id && list1[0].valid === true);

  /* ---------- 最近三次备份保留 ---------- */
  section('最近三次备份保留 · 损坏备份不误删');
  const baseKeep = makeTemp('keep');
  let clock = 1700000000000;
  const keepGuard = createDataGuard({
    userDataDir: baseKeep, installDir: path.join(baseKeep, 'install'), appVersion: '1.1.0', port: 3789,
    now: () => clock
  });
  await keepGuard.bootstrap({ snapshot: snapshotS1, marker: null });
  const createdIds = [];
  for (let i = 0; i < 3; i += 1) {
    clock += 60000;
    const res = await keepGuard.createBackup({ reason: 'manual' });
    createdIds.push(res.backup.id);
  }
  eq('前三份备份保留', (await keepGuard.listBackups()).map(b => b.id).sort(), createdIds.slice().sort());
  // 旧备份损坏：第 4 份写入前先构造损坏备份（更旧时间），确认清理时不删除损坏备份
  clock += 60000;
  const b4 = await keepGuard.createBackup({ reason: 'manual' });
  check('第 4 份成功后按时间清理最旧一份', b4.ok === true && b4.pruned.includes(createdIds[0]));
  const remainingAfter4 = (await keepGuard.listBackups()).map(b => b.id);
  check('保留最新 3 份', remainingAfter4.length === 3 && !remainingAfter4.includes(createdIds[0]));
  // 再创建第 5 份，然后手工把第 4 份（现在最旧）篡改，验证以后清理不会删掉损坏副本
  clock += 60000;
  const b5 = await keepGuard.createBackup({ reason: 'manual' });
  check('第 5 份清理旧备份', b5.ok === true && b5.pruned.includes(createdIds[1]));
  // 选定当前最旧的备份（createdIds[2]）篡改其内部文件
  const tamperId = createdIds[2];
  const tamperDir = path.join(baseKeep, 'update-data', 'backups', tamperId);
  const tamperManifest = readJson(path.join(tamperDir, 'manifest.json'));
  const victimFile = path.join(tamperDir, tamperManifest.payload.files[0].storedAs);
  fs.writeFileSync(victimFile, Buffer.concat([fs.readFileSync(victimFile), Buffer.from('tampered')]));
  clock += 60000;
  const b6 = await keepGuard.createBackup({ reason: 'manual' });
  check('创建第 6 份后，损坏的旧备份被跳过不删除', b6.ok === true &&
    b6.pruned.every(id => id !== tamperId) && fs.existsSync(tamperDir));

  // 删除失败（权限/占用）不丢数据、不影响备份成功
  const baseRmFail = makeTemp('rmfail');
  let clock2 = 1700000000000;
  const wrappedRmFail = Object.create(fs);
  wrappedRmFail.rmSync = () => { const err = new Error('EBUSY: resource busy'); err.code = 'EBUSY'; throw err; };
  const rmGuard = createDataGuard({
    userDataDir: baseRmFail, installDir: path.join(baseRmFail, 'install'), appVersion: '1.1.0', port: 3789,
    now: () => clock2, fs: wrappedRmFail
  });
  await rmGuard.bootstrap({ snapshot: snapshotS1, marker: null });
  for (let i = 0; i < 5; i += 1) { clock2 += 60000; await rmGuard.createBackup({ reason: 'manual' }); }
  const stillThere = (await rmGuard.listBackups()).length;
  check('清理删除失败时不丢备份也不报错', stillThere === 5);

  /* ---------- 待升级标记保护备份 ---------- */
  section('未完成升级引用的备份不被清理');
  const basePend = makeTemp('pending-protect');
  let clock3 = 1700000000000;
  const pendGuard = createDataGuard({
    userDataDir: basePend, installDir: path.join(basePend, 'install'), appVersion: '1.1.0', port: 3789,
    now: () => clock3
  });
  await pendGuard.bootstrap({ snapshot: snapshotS1, marker: null });
  const oldBackup = await pendGuard.createBackup({ reason: 'pre-upgrade', targetVersion: '1.1.1' });
  const badMark = await pendGuard.markUpgradePending({ backupId: 'bk-not-exist-000', fromVersion: '1.1.0', toVersion: '1.1.1' });
  check('不存在的备份不能被标记为待升级引用', badMark.ok === false);
  const mark = await pendGuard.markUpgradePending({ backupId: oldBackup.backup.id, fromVersion: '1.1.0', toVersion: '1.1.1' });
  check('标记待升级成功', mark.ok === true && mark.pending.backupId === oldBackup.backup.id);
  for (let i = 0; i < 4; i += 1) {
    clock3 += 60000;
    await pendGuard.createBackup({ reason: 'manual' });
  }
  const pendList = await pendGuard.listBackups();
  check('被引用备份时间最早但仍在列表中', pendList.some(item => item.id === oldBackup.backup.id));
  check('列表标记 protectedByPending', pendList.find(item => item.id === oldBackup.backup.id).protectedByPending === true);
  check('被引用备份目录仍存在', fs.existsSync(path.join(basePend, 'update-data', 'backups', oldBackup.backup.id)));
  check('有效备份数量为 4（3 份最新 + 1 份受保护）', pendList.filter(item => item.valid).length === 4);
  const pendingNow = await pendGuard.getPendingUpgrade();
  check('读取待升级标记', pendingNow && pendingNow.backupId === oldBackup.backup.id);
  const cleared = await pendGuard.clearUpgradePending();
  check('清除待升级标记', cleared.ok === true && cleared.cleared === true && (await pendGuard.getPendingUpgrade()) === null);
  clock3 += 60000;
  const afterClear = await pendGuard.createBackup({ reason: 'manual' });
  check('标记清除后旧备份可按保留策略清理', afterClear.ok === true && afterClear.pruned.includes(oldBackup.backup.id));

  /* ---------- 破坏性恢复 + 安全备份 + 待恢复标记 ---------- */
  section('从备份恢复 · 恢复前备份当前数据 · 恢复后重建待恢复状态');
  // 将当前状态改为 S2：所有受管文件都变化，并新增一个不在备份中的轴文件
  const snapshotS2 = {
    format: 'wwaxis-local-snapshot',
    keys: Object.assign({}, snapshotS1.keys, {
      wuthering_axis_teams_v1: JSON.stringify({ teams: [{ id: 't-new', name: '新队伍', members: ['c9', null, null] }], activeId: 't-new' }),
      wuthering_axis_draft_v1: JSON.stringify({ startupSteps: [{ id: 'new', charId: 'c9', time: 7 }], loopSteps: [] })
    })
  };
  // 用旧 guard 的同步标记先推一次才能改写存档
  const oldMarker = { archiveId: env1.boot.archiveId, revision: 1 };
  const s2Sync = await env1.guard.sync({ snapshot: snapshotS2, marker: oldMarker });
  check('构造恢复前新状态 S2', s2Sync.ok === true && s2Sync.revision === 2);
  const settingsV2 = Object.assign({}, settingsV1, { keymap: { start: 'KeyJ', next: 'KeyK' }, hotkey: 'Alt+Shift+Q' });
  fs.writeFileSync(path.join(env1.userData, 'overlay-settings.json'), JSON.stringify(settingsV2, null, 2), 'utf8');
  const storeV2 = { axes: [{ id: 'axis_new', name: '新轴库条目' }], shares: [{ id: 's1' }] };
  fs.writeFileSync(path.join(env1.userData, 'data', 'store.json'), JSON.stringify(storeV2, null, 2), 'utf8');
  fs.writeFileSync(path.join(env1.userData, 'character-packs', 'my-pack.json'), JSON.stringify({ id: 'user-pack-1', name: '改过的角色包' }), 'utf8');
  fs.writeFileSync(path.join(env1.axisDir, '轴-1.wwaxis'), '{"changed":true}', 'utf8');
  fs.writeFileSync(path.join(env1.axisDir, '新增轴.wwaxis'), '{"new":true}', 'utf8');
  const restore1 = await env1.guard.restoreBackup(b1Id);
  check('恢复成功并提示需要重载', restore1.ok === true && restore1.requiresReload === true && restore1.archiveRestored === true);
  check('恢复前已备份当前数据 S2', !!restore1.safetyBackupId && restore1.safetyBackupId !== b1Id);
  const safetyVerify = await env1.guard.verifyBackup(restore1.safetyBackupId);
  check('恢复前安全备份可校验', safetyVerify.ok === true);
  const safetyDir = path.join(env1.userData, 'update-data', 'backups', restore1.safetyBackupId);
  const safetyManifest = readJson(path.join(safetyDir, 'manifest.json'));
  const safetySettings = fs.readFileSync(path.join(safetyDir, safetyManifest.payload.files.find(f => f.kind === 'settings').storedAs), 'utf8');
  check('安全备份保存的是恢复前（S2）内容', JSON.parse(safetySettings).hotkey === 'Alt+Shift+Q');
  const restoredSettings = readJson(path.join(env1.userData, 'overlay-settings.json'));
  check('快捷键与悬浮窗设置恢复为备份时内容', restoredSettings.hotkey === 'Ctrl+Shift+F9' &&
    JSON.stringify(restoredSettings.keymap) === JSON.stringify(settingsV1.keymap));
  check('后端数据恢复为备份时内容', JSON.stringify(readJson(path.join(env1.userData, 'data', 'store.json'))) === JSON.stringify(storeV1));
  check('角色包恢复为备份时内容', JSON.stringify(readJson(path.join(env1.userData, 'character-packs', 'my-pack.json'))) === JSON.stringify(packV1));
  check('轴文件恢复为备份时内容', fileHash(path.join(env1.axisDir, '轴-1.wwaxis')) ===
    sha256Hex(fs.readFileSync(path.join(b1Dir, axisEntries.find(item => item.relPath === '轴-1.wwaxis').storedAs))));
  check('备份之外的新增轴文件不被删除', fs.existsSync(path.join(env1.axisDir, '新增轴.wwaxis')));
  const restoredArchiveDoc = readJson(env1.archiveFile);
  const restoredArchiveCheck = validateArchiveDocument(restoredArchiveDoc);
  check('恢复的稳定存档校验通过并带 pendingHydrate', restoredArchiveCheck.ok === true &&
    restoredArchiveDoc.payload.pendingHydrate === true && restoredArchiveDoc.payload.restoredFrom.backupId === b1Id);
  eq('恢复后存档数据回到 S1（旧队伍 / 旧草稿）', restoredArchiveDoc.payload.data.keys.wuthering_axis_teams_v1, snapshotS1.keys.wuthering_axis_teams_v1);
  const bootAfterRestore = await env1.guard.bootstrap({ snapshot: snapshotS2, marker: oldMarker });
  check('恢复后首次启动强制用备份数据覆盖当前来源', bootAfterRestore.ok === true && bootAfterRestore.action === 'hydrate' &&
    bootAfterRestore.force === true && bootAfterRestore.snapshot.keys.wuthering_axis_teams_v1 === snapshotS1.keys.wuthering_axis_teams_v1);
  const ack = await env1.guard.ackHydrate();
  check('确认恢复后 pendingHydrate 清除且代数前进', ack.ok === true && readJson(env1.archiveFile).payload.pendingHydrate === false);
  const bootSettled = await env1.guard.bootstrap({ snapshot: bootAfterRestore.snapshot, marker: ack.marker });
  check('恢复完成后进入正常同步状态', bootSettled.action === 'in_sync' && bootSettled.ok === true);

  /* ---------- 外部自定义轴目录 · 同名恢复需确认 ---------- */
  section('自定义轴目录（外部） · 恢复同名文件需确认');
  const baseCustom = makeTemp('custom');
  const externalAxis = path.join(baseCustom, '自定义 轴目录 测试');
  const env2 = await buildUserData(baseCustom, { axisDir: externalAxis });
  fs.writeFileSync(path.join(env2.userData, 'overlay-settings.json'),
    JSON.stringify(Object.assign({}, settingsV1, { files: { axisDir: externalAxis } }), null, 2), 'utf8');
  const customInv = await env2.guard.inventory();
  const customAxisItem = customInv.managedFiles.find(item => item.id === 'axisFiles');
  check('清单识别自定义外部轴目录', customAxisItem.custom === true && customAxisItem.external === true &&
    customAxisItem.path === externalAxis);
  const customBackup = await env2.guard.createBackup({ reason: 'pre-upgrade', targetVersion: '1.1.1' });
  check('自定义轴目录备份成功', customBackup.ok === true && customBackup.backup.fileCount === 7);
  const customManifest = readJson(path.join(env2.userData, 'update-data', 'backups', customBackup.backup.id, 'manifest.json'));
  check('清单记录自定义轴目录与外部标记', customManifest.payload.axisDirCustom === true &&
    customManifest.payload.axisDir === externalAxis &&
    customManifest.payload.files.filter(f => f.kind === 'axis').every(f => f.external === true));
  const externalFile = path.join(externalAxis, '中文 轴.wwaxis');
  fs.writeFileSync(externalFile, '{"modified":true}', 'utf8');
  const extBefore = fileHash(externalFile);
  const beforeRestoreList = await env2.guard.listBackups();
  const needConfirm = await env2.guard.restoreBackup(customBackup.backup.id);
  check('外部同名文件恢复前必须确认', needConfirm.ok === false &&
    needConfirm.errorCode === 'external_confirmation_required' && Array.isArray(needConfirm.externalFiles) &&
    needConfirm.externalFiles.some(item => item.fileName === '中文 轴.wwaxis' && item.path === externalFile));
  check('未确认时外部文件未被改动', fileHash(externalFile) === extBefore);
  check('未确认时不产生安全备份 / 修改', (await env2.guard.listBackups()).length === beforeRestoreList.length);
  const extRestore = await env2.guard.restoreBackup(customBackup.backup.id, { confirmExternal: true });
  check('确认后恢复成功', extRestore.ok === true);
  check('外部轴文件内容已从改动状态还原', fileHash(externalFile) !== extBefore);
  const extRestoredSettings = readJson(path.join(env2.userData, 'overlay-settings.json'));
  check('设置中的自定义轴目录路径保持', extRestoredSettings.files.axisDir === externalAxis);
  check('外部轴文件内容与备份副本一致', fileHash(externalFile) === fileHash(path.join(
    env2.userData, 'update-data', 'backups', customBackup.backup.id, 'files', 'axis', '中文 轴.wwaxis'
  )));

  /* ---------- 备份失败：读取失败 / 写失败不会留下半成品或删除旧备份 ---------- */
  section('备份失败处理');
  const baseFail = makeTemp('backupfail');
  const env3 = await buildUserData(baseFail);
  const goodBackup = await env3.guard.createBackup({ reason: 'manual' });
  check('基准备份成功', goodBackup.ok === true);
  const readFailFs = Object.create(fs);
  readFailFs.readFileSync = function (file, ...args) {
    if (String(file).includes('my-pack.json')) {
      const err = new Error('EACCES: cannot read pack');
      err.code = 'EACCES';
      throw err;
    }
    return fs.readFileSync(file, ...args);
  };
  const readFailGuard = createDataGuard({
    userDataDir: env3.userData, installDir: env3.installDir, appVersion: '1.1.0', port: 3789, fs: readFailFs
  });
  const failRead = await readFailGuard.createBackup({ reason: 'manual' });
  check('读取受管文件失败 → 备份失败', failRead.ok === false && failRead.errorCode === 'backup_failed');
  check('失败后无半成品目录残留', !fs.readdirSync(path.join(env3.userData, 'update-data', 'backups'))
    .some(name => name.startsWith('.tmp-')));
  check('失败不影响已有备份', (await env3.guard.listBackups()).some(b => b.id === goodBackup.backup.id));

  let failManifestRename = true;
  const manifestFailFs = Object.create(fs);
  manifestFailFs.renameSync = function (from, to) {
    if (failManifestRename && String(from).includes('.manifest.json.tmp-')) {
      failManifestRename = false;
      const err = new Error('ENOSPC: disk full');
      err.code = 'ENOSPC';
      throw err;
    }
    return fs.renameSync(from, to);
  };
  const manifestFailGuard = createDataGuard({
    userDataDir: env3.userData, installDir: env3.installDir, appVersion: '1.1.0', port: 3789, fs: manifestFailFs
  });
  const failManifest = await manifestFailGuard.createBackup({ reason: 'manual' });
  check('清单写入失败（磁盘满）→ 备份失败', failManifest.ok === false);
  check('清单写入失败后无半成品且旧备份完好', !fs.readdirSync(path.join(env3.userData, 'update-data', 'backups'))
    .some(name => name.startsWith('.tmp-')) && (await env3.guard.listBackups()).length === 1);

  /* ---------- 损坏备份拒绝恢复 ---------- */
  section('损坏 / 篡改 / 未知版本备份拒绝恢复');
  const baseCorrupt = makeTemp('corrupt');
  const env4 = await buildUserData(baseCorrupt);
  const bGood = await env4.guard.createBackup({ reason: 'manual' });
  const bGoodId = bGood.backup.id;
  const bGoodDir = path.join(env4.userData, 'update-data', 'backups', bGoodId);
  const settingsHashBefore = fileHash(path.join(env4.userData, 'overlay-settings.json'));

  // 篡改备份内文件
  const goodManifestText = fs.readFileSync(path.join(bGoodDir, 'manifest.json'), 'utf8');
  const storedSettings = path.join(bGoodDir, 'files', 'settings', 'overlay-settings.json');
  const originalStored = fs.readFileSync(storedSettings);
  fs.writeFileSync(storedSettings, Buffer.from('{"tampered":true}', 'utf8'));
  const verifyBad = await env4.guard.verifyBackup(bGoodId);
  check('verifyBackup 识别文件被篡改', verifyBad.ok === false && verifyBad.errors.some(e => e.code === 'stored_checksum'));
  const restoreBad = await env4.guard.restoreBackup(bGoodId);
  check('损坏备份拒绝恢复', restoreBad.ok === false && restoreBad.errorCode === 'backup_verify_failed');
  check('拒绝恢复时当前数据未被改动', fileHash(path.join(env4.userData, 'overlay-settings.json')) === settingsHashBefore);
  check('拒绝恢复时不新增安全备份', (await env4.guard.listBackups()).length === 1);
  fs.writeFileSync(storedSettings, originalStored);

  // 篡改清单校验和
  const tamperedManifest = JSON.parse(goodManifestText);
  tamperedManifest.payload.reason = 'pre-upgrade';
  fs.writeFileSync(path.join(bGoodDir, 'manifest.json'), JSON.stringify(tamperedManifest, null, 2), 'utf8');
  const verifyManifest = await env4.guard.verifyBackup(bGoodId);
  check('verifyBackup 识别清单校验和不匹配', verifyManifest.ok === false &&
    verifyManifest.errors.some(e => e.code === 'manifest_checksum'));
  check('清单被篡改时拒绝恢复', (await env4.guard.restoreBackup(bGoodId)).errorCode === 'backup_verify_failed');

  // 未知版本备份
  const futureManifest = JSON.parse(goodManifestText);
  futureManifest.version = 2;
  fs.writeFileSync(path.join(bGoodDir, 'manifest.json'), JSON.stringify(futureManifest, null, 2), 'utf8');
  const verifyFuture = await env4.guard.verifyBackup(bGoodId);
  check('未知高版本备份识别为 unknown_version', verifyFuture.ok === false &&
    verifyFuture.errors.some(e => e.code === 'unknown_version'));
  const restoreFuture = await env4.guard.restoreBackup(bGoodId);
  check('未知高版本备份拒绝恢复', restoreFuture.ok === false && restoreFuture.errorCode === 'backup_unknown_version');
  fs.writeFileSync(path.join(bGoodDir, 'manifest.json'), goodManifestText, 'utf8');
  check('还原清单后备份重新可用', (await env4.guard.verifyBackup(bGoodId)).ok === true);

  // 清单路径越界（恶意备份）
  const evilDir = path.join(env4.userData, 'update-data', 'backups', 'bk-evil-manifest-0001');
  fs.cpSync(bGoodDir, evilDir, { recursive: true });
  const evilManifest = JSON.parse(goodManifestText);
  evilManifest.payload.id = 'bk-evil-manifest-0001';
  evilManifest.payload.files[0].relPath = '../../escape.wwaxis';
  evilManifest.payload.files[0].kind = 'axis';
  evilManifest.checksum = computeChecksum(evilManifest.payload);
  fs.writeFileSync(path.join(evilDir, 'manifest.json'), JSON.stringify(evilManifest, null, 2), 'utf8');
  const evilVerify = await env4.guard.verifyBackup('bk-evil-manifest-0001');
  check('清单中的越界 relPath 被拒绝', evilVerify.ok === false &&
    evilVerify.errors.some(e => e.code === 'manifest_entry'));
  const evilRestore = await env4.guard.restoreBackup('bk-evil-manifest-0001');
  check('越界备份拒绝恢复', evilRestore.ok === false && evilRestore.errorCode === 'backup_verify_failed');
  const evilIdRestore = await env4.guard.restoreBackup('../../outside');
  check('非法备份编号被拒绝', evilIdRestore.ok === false && evilIdRestore.errorCode === 'backup_verify_failed');
  check('resolveWithin 拒绝 .. / 绝对路径', (() => {
    try { resolveWithin(baseCorrupt, '../outside.json'); return false; } catch (err) { return err.code === 'PATH_ESCAPE'; }
  })() && (() => {
    try { resolveWithin(baseCorrupt, path.join(baseCorrupt, 'abs.json')); return false; } catch (err) { return err.code === 'PATH_ESCAPE'; }
  })());

  /* ---------- 恢复中断回滚 ---------- */
  section('恢复中断 · 自动回滚到恢复前状态');
  const baseRb = makeTemp('rollback');
  const env5 = await buildUserData(baseRb);
  const rbBackup = await env5.guard.createBackup({ reason: 'manual' });
  // 修改所有受管文件为新状态
  fs.writeFileSync(path.join(env5.userData, 'overlay-settings.json'), JSON.stringify({ overlay: {}, keymap: { start: 'KeyZ' } }), 'utf8');
  fs.writeFileSync(path.join(env5.userData, 'data', 'store.json'), JSON.stringify({ axes: [{ id: 'new' }] }), 'utf8');
  fs.writeFileSync(path.join(env5.userData, 'character-packs', 'my-pack.json'), '{"changed":1}', 'utf8');
  fs.writeFileSync(path.join(env5.axisDir, '轴-1.wwaxis'), '{"changed":2}', 'utf8');
  const beforeHashes = {
    archive: fileHash(env5.archiveFile),
    settings: fileHash(path.join(env5.userData, 'overlay-settings.json')),
    store: fileHash(path.join(env5.userData, 'data', 'store.json')),
    pack: fileHash(path.join(env5.userData, 'character-packs', 'my-pack.json')),
    axis: fileHash(path.join(env5.axisDir, '轴-1.wwaxis'))
  };
  const storeTarget = path.join(env5.userData, 'data', 'store.json');
  let armStoreFail = true;
  const rbFs = Object.create(fs);
  rbFs.renameSync = function (from, to) {
    if (armStoreFail && String(to) === storeTarget) {
      armStoreFail = false;
      const err = new Error('EPERM: restore interrupted');
      err.code = 'EPERM';
      throw err;
    }
    return fs.renameSync(from, to);
  };
  const rbGuard = createDataGuard({
    userDataDir: env5.userData, installDir: env5.installDir, appVersion: '1.1.0', port: 3789, fs: rbFs
  });
  const backupCountBefore = (await env5.guard.listBackups()).length;
  const failedRestore = await rbGuard.restoreBackup(rbBackup.backup.id);
  check('恢复写入失败 → 回滚到恢复前', failedRestore.ok === false &&
    failedRestore.errorCode === 'restore_failed_rolled_back' && failedRestore.rolledBack === true);
  eq('已写入的存档 / 设置 / 数据 / 角色包 / 轴全部还原为恢复前字节', {
    archive: fileHash(env5.archiveFile),
    settings: fileHash(path.join(env5.userData, 'overlay-settings.json')),
    store: fileHash(storeTarget),
    pack: fileHash(path.join(env5.userData, 'character-packs', 'my-pack.json')),
    axis: fileHash(path.join(env5.axisDir, '轴-1.wwaxis'))
  }, beforeHashes);
  check('回滚后存档没有 pendingHydrate 标记', readJson(env5.archiveFile).payload.pendingHydrate === false);
  check('回滚后临时回滚目录清理', !fs.readdirSync(path.join(env5.userData, 'update-data')).some(name => name.startsWith('.restore-rollback-')));
  check('回滚后安全备份仍保留（不删除唯一可用副本）',
    (await env5.guard.listBackups()).length === backupCountBefore + 1 && !!failedRestore.safetyBackupId &&
    (await env5.guard.verifyBackup(failedRestore.safetyBackupId)).ok === true);

  // 回滚本身失败时保留回滚副本目录
  const baseRbFail = makeTemp('rollbackfail');
  const env6 = await buildUserData(baseRbFail);
  const rb6Backup = await env6.guard.createBackup({ reason: 'manual' });
  const rb6Store = path.join(env6.userData, 'data', 'store.json');
  const rb6Archive = env6.archiveFile;
  let failStoreOnce = true;
  let failArchiveRollback = false;
  const rb6Fs = Object.create(fs);
  rb6Fs.renameSync = function (from, to) {
    const target = String(to);
    if (failStoreOnce && target === rb6Store) {
      failStoreOnce = false;
      failArchiveRollback = true;
      const err = new Error('EPERM: store blocked');
      err.code = 'EPERM';
      throw err;
    }
    if (failArchiveRollback && target === rb6Archive) {
      failArchiveRollback = false;
      const err = new Error('EPERM: rollback blocked');
      err.code = 'EPERM';
      throw err;
    }
    return fs.renameSync(from, to);
  };
  const rb6Guard = createDataGuard({
    userDataDir: env6.userData, installDir: env6.installDir, appVersion: '1.1.0', port: 3789, fs: rb6Fs
  });
  const rbf = await rb6Guard.restoreBackup(rb6Backup.backup.id);
  check('回滚写入也失败 → 明确报告 rollback_failed 并保留回滚目录', rbf.ok === false &&
    rbf.errorCode === 'rollback_failed' && rbf.rolledBack === false &&
    typeof rbf.rollbackDir === 'string' && fs.existsSync(rbf.rollbackDir));

  /* ---------- 安全备份失败阻止恢复 ---------- */
  section('恢复前安全备份失败 → 中止恢复不改动文件');
  const baseSafeFail = makeTemp('safetyfail');
  const env7 = await buildUserData(baseSafeFail);
  const ef7Backup = await env7.guard.createBackup({ reason: 'manual' });
  const settingsBefore7 = fileHash(path.join(env7.userData, 'overlay-settings.json'));
  fs.writeFileSync(path.join(env7.userData, 'overlay-settings.json'), '{"current":true}', 'utf8');
  const currentSettingsHash7 = fileHash(path.join(env7.userData, 'overlay-settings.json'));
  let failSafetyManifest = true;
  const safetyFailFs = Object.create(fs);
  safetyFailFs.renameSync = function (from, to) {
    if (failSafetyManifest && String(from).includes('.manifest.json.tmp-') && String(to).includes('.tmp-bk-')) {
      failSafetyManifest = false;
      const err = new Error('ENOSPC: no space');
      err.code = 'ENOSPC';
      throw err;
    }
    return fs.renameSync(from, to);
  };
  const safetyFailGuard = createDataGuard({
    userDataDir: env7.userData, installDir: env7.installDir, appVersion: '1.1.0', port: 3789, fs: safetyFailFs
  });
  const safetyFailRestore = await safetyFailGuard.restoreBackup(ef7Backup.backup.id);
  check('安全备份失败 → safety_backup_failed', safetyFailRestore.ok === false &&
    safetyFailRestore.errorCode === 'safety_backup_failed');
  check('安全备份失败时目标文件完全未改动', fileHash(path.join(env7.userData, 'overlay-settings.json')) === currentSettingsHash7);
  check('前置备份本身未被影响', (await env7.guard.verifyBackup(ef7Backup.backup.id)).ok === true);
  void settingsBefore7;

  /* ---------- 链接越界防护 ---------- */
  section('链接 / 符号链接越界防护');
  const baseLink = makeTemp('link');
  const outsideDir = path.join(baseLink, '外部机密目录');
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'secret.wwaxis'), '{"secret":"must-not-backup"}', 'utf8');
  const envLink = await buildUserData(baseLink);
  let junctionCreated = false;
  try {
    fs.symlinkSync(outsideDir, path.join(envLink.axisDir, 'escape.wwaxis'), 'junction');
    junctionCreated = true;
  } catch (err) { junctionCreated = false; }
  if (!junctionCreated) {
    try {
      fs.symlinkSync(outsideDir, path.join(envLink.axisDir, 'escape-link'), 'dir');
      junctionCreated = true;
    } catch (err) { junctionCreated = false; }
  }
  check('测试环境可创建目录链接（用于越界验证）', junctionCreated === true);
  if (junctionCreated) {
    const linkBackup = await envLink.guard.createBackup({ reason: 'manual' });
    check('存在链接条目时备份仍可完成', linkBackup.ok === true);
    check('链接条目被跳过并记录告警', linkBackup.warnings.some(text => text.includes('链接')) &&
      linkBackup.warnings.some(text => text.includes('escape')));
    const linkManifest = readJson(path.join(envLink.userData, 'update-data', 'backups', linkBackup.backup.id, 'manifest.json'));
    check('外部机密目录内容未进入备份', linkManifest.payload.files.every(entry => !entry.relPath.includes('secret')) &&
      !fs.readdirSync(path.join(envLink.userData, 'update-data', 'backups', linkBackup.backup.id, 'files', 'axis')).some(name => name.includes('escape')));
    // 恢复目标被替换为链接时拒绝（在安全备份之前中止）
    const victimAxis = path.join(envLink.axisDir, '轴-1.wwaxis');
    fs.rmSync(victimAxis);
    try {
      fs.symlinkSync(outsideDir, victimAxis, 'junction');
      const linkRestore = await envLink.guard.restoreBackup(linkBackup.backup.id);
      check('恢复目标为链接 → 拒绝且不改动其他文件', linkRestore.ok === false && linkRestore.errorCode === 'target_unsafe');
      check('链接恢复失败时未触碰设置文件', readJson(path.join(envLink.userData, 'overlay-settings.json')).hotkey === 'Ctrl+Shift+F9');
    } catch (err) {
      check('恢复目标为链接 → 拒绝且不改动其他文件', false, err.message);
    } finally {
      try { fs.unlinkSync(victimAxis); } catch (err) { /* 忽略 */ }
    }
    try { fs.unlinkSync(path.join(envLink.axisDir, 'escape.wwaxis')); } catch (err) { /* 链接清理失败由临时目录统一清理 */ }
  }

  cleanup();
  console.log('\n' + '-'.repeat(56));
  console.log(`备份与恢复单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch(err => {
  cleanup();
  console.error('测试异常:', err);
  process.exit(1);
});
