#!/usr/bin/env node
/* ============================================================
 * 一键测试入口
 *
 *   node tests/run-all.mjs        # 单测 + Electron 集成测试
 *   npm test
 *
 * 集成测试会短暂弹出一次悬浮窗（测试结束自动关闭）。
 * ============================================================ */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { run: runManaged } = require('./test-temp.cjs');
const unitOnly = process.argv.includes('--unit-only') || process.env.WW_UNIT_ONLY === '1';

function run(command, args, label) {
  console.log('\n' + '='.repeat(56));
  console.log('▶ ' + label);
  console.log('='.repeat(56));
  return runManaged(command, args, label);
}

const axisFileCode = await run(process.execPath, ['tests/unit/axis-file.test.js'], '纯逻辑单测 · axis-file');
const runtimeCode = await run(process.execPath, ['tests/unit/axis-runtime.test.js'], '纯逻辑单测 · axis-runtime（P2 状态机）');
const shareCode = await run(process.execPath, ['tests/unit/share.test.js'], '纯逻辑单测 · share');
const updaterCode = await run(process.execPath, ['tests/unit/updater.test.js'], '纯逻辑单测 · updater（P4 版本检查）');
const updateUnits = [];
for (const suite of [
  'update-engine', 'update-engine-ipc', 'update-engine-adapter', 'update-ui',
  'update-data-archive', 'update-data-backup', 'update-data-renderer',
  'update-artifacts', 'update-lifecycle', 'update-security-matrix', 'update-signing'
]) {
  updateUnits.push(await run(process.execPath, ['tests/unit/' + suite + '.test.js'], '应用更新 · ' + suite));
}
const teamCode = await run(process.execPath, ['tests/unit/team-slot.test.js'], '纯逻辑单测 · team-slot（鼠标队伍栏）');
const drawerCode = await run(process.execPath, ['tests/unit/character-drawer.test.js'], '纯逻辑单测 · 角色抽屉（搜索 / 筛选 / 选人 / 交换）');
const skillsCode = await run(process.execPath, ['tests/unit/skills-panel-model.test.js'], '纯逻辑单测 · 技能栏与插入位置');
const overlayPosCode = await run(process.execPath, ['tests/unit/overlay-position.test.js'], '纯逻辑单测 · overlay-position（多屏/DPI）');
const kitsCode = await run(process.execPath, ['tests/unit/character-kits.test.js'], '纯逻辑单测 · character-kits（角色机制数据）');
const mechanicsCode = await run(process.execPath, ['tests/unit/mechanics.test.js'], '纯逻辑单测 · mechanics（机制判定口径）');
const timelineCode = await run(process.execPath, ['tests/unit/timeline-history.test.js'], '纯逻辑单测 · timeline（撤销 / 多选 / 比例）');
const batchCode = await run(process.execPath, ['tests/unit/timeline-batch.test.js'], '纯逻辑单测 · 批量操作与拆分边界');
const lanesCode = await run(process.execPath, ['tests/unit/timeline-lanes.test.js'], '纯逻辑单测 · 三人分轨（角色行 / 起点 / 切人连接）');
const marqueeCode = await run(process.execPath, ['tests/unit/timeline-lane-marquee.test.js'], '纯逻辑单测 · 分轨鼠标框选几何与选区');
const keysCode = await run(process.execPath, ['tests/unit/timeline-keys.test.js'], '纯逻辑单测 · 按键谱分组与键位');
const timeCode = await run(process.execPath, ['tests/unit/timeline-time.test.js'], '纯逻辑单测 · 时间轴坐标一致性（最小宽度 / 刻度 / 长轴）');
const warningCode = await run(process.execPath, ['tests/unit/step-warnings.test.js'], '纯逻辑单测 · 冷却与步骤警告');
const practiceCode = await run(process.execPath, ['tests/unit/practice.test.js'], '纯逻辑单测 · 跟练预览与计时');
const dataCode = await run(process.execPath, ['tests/unit/data-validate.test.js'], '数据校验 · characters / character-kits');
const packSyncCode = await run(process.execPath, ['tests/unit/character-pack-sync.test.js'], '数据同步 · characters.js ↔ 内置角色包');
const contractCode = await run(process.execPath, ['tests/unit/dom-contract.test.js'], '纯逻辑单测 · 模块契约（DOM id / 脚本顺序 / 跨模块导出）');
const v4Code = await run(process.execPath, ['tests/unit/v4.test.js'], '纯逻辑单测 · .wwaxis v4（变量 / 条件 / 循环轮数 / 锚点）');
const browserFileCode = await run(process.execPath, ['tests/unit/browser-file.test.js'], '浏览器文件读写');
const backupCode = await run(process.execPath, ['tests/unit/backup.test.js'], '纯逻辑单测 · 设置备份 / .wwteam 队伍文件');
const i18nCode = await run(process.execPath, ['tests/unit/i18n-packs.test.js'], '纯逻辑单测 · i18n / 角色数据包');
const recommendCode = await run(process.execPath, ['tests/unit/recommend.test.js'], '纯逻辑单测 · recommend（组合评分边界 / 配队库联动）');
const rotationOpsCode = await run(process.execPath, ['tests/unit/rotation-operations.test.js'], '推荐轴 · rotation-operations（操作库与多次出场）');
const rotationTimingCode = await run(process.execPath, ['tests/unit/rotation-timing.test.js'], '推荐轴 · rotation-timing（30 秒与冷却复核）');
const rotationStrategiesCode = await run(process.execPath, ['tests/unit/rotation-strategies.test.js'], '推荐轴 · rotation-strategies（候选评分与策略）');
const rotationReportCode = await run(process.execPath, ['tests/unit/rotation-report.test.js'], '推荐轴 · rotation-report（生成报告）');
const rotationRegressionCode = await run(process.execPath, ['tests/unit/rotation-regression.test.js'], '推荐轴 · rotation-regression（统一集成回归）');
const teamLibraryCode = await run(process.execPath, ['tests/unit/team-library.test.js'], '纯逻辑单测 · team-library（社区配队库）');
const themeCode = await run(process.execPath, ['tests/unit/theme.test.js'], '纯逻辑单测 · theme（自定义配色对比度）');
const teamAxisCode = await run(process.execPath, ['tests/unit/team-axis.test.js'], '纯逻辑单测 · team-axis（每队一份轴）');
const recorderCode = await run(process.execPath, ['tests/unit/recorder.test.js'], '纯逻辑单测 · recorder（操作录制状态机）');
const captureUnits = [];
for (const suite of ['game-permission','game-input-broker','recording-helper-transport','record-permission','record-renderer-order','practice-compatibility']) {
  captureUnits.push(await run(process.execPath, ['tests/unit/' + suite + '.test.js'], '录制/跟练权限 · ' + suite));
}
const axisFilesCode = await run(process.execPath, ['tests/unit/axis-files.test.js'], '纯逻辑单测 · axis-files（自定义轴文件目录）');
const hotkeyCode = await run(process.execPath, ['tests/unit/hotkey-accel.test.js'], '纯逻辑单测 · hotkey-accel（悬浮窗快捷键）');
const serverSecurityCode = await run(process.execPath, ['tests/unit/server-security.test.js'], '纯逻辑单测 · server-security（Host / Origin / CSP）');
const apiCode = await run(process.execPath, ['tests/unit/api.test.js'], '纯逻辑单测 · api（后端健康检查）');
const i18nDomCode = await run(process.execPath, ['tests/unit/i18n-dom.test.js'], '纯逻辑单测 · i18n DOM（翻译 / 属性 / 异常数据）');
const settingsCode = await run(process.execPath, ['tests/unit/desktop-settings.test.js'], '纯逻辑单测 · settings（设置持久化 / 版本迁移）');
const appearanceCode = await run(process.execPath, ['tests/unit/overlay-appearance.test.js'], '纯逻辑单测 · overlay-appearance（玩家自定义外观）');
const structureCode = await run(process.execPath, ['tests/unit/structure-budget.test.js'], '结构预算 · 业务模块行数 / 脚本规模');
const dependencyCode = await run(process.execPath, ['tests/unit/dependency-graph.test.js'], '结构约束 · 桌面模块依赖图');
const gamepadUnits = [];
for (const name of ['glyphs', 'service', 'settings', 'runtime', 'overlay', 'recording']) {
  gamepadUnits.push(await run(process.execPath, ['tests/unit/gamepad-' + name + '.test.js'], '手柄单测 · ' + name));
}
const cloudUnits = [
  await run(process.execPath, ['tests/unit/cloud-share-desktop.test.js'], '云端分享 · cloud-share-desktop.test.js'),
  await run(process.execPath, ['tests/s4-cloud-share/wiring.test.js'], '云端分享 · wiring.test.js'),
  await run(process.execPath, ['tests/unit/cloud-share-s8.test.js'], '云端分享 · S8 隔离配置'),
  await run(process.execPath, ['tests/unit/cloud-share-contract.test.js'], '云端分享 · cloud-share-contract.test.js')
];
const roleMotion = await run(process.execPath, ['tests/unit/overlay-role-motion.test.js'], '悬浮窗角色分组与动效');
const tempCode = await run(process.execPath, ['tests/unit/test-temp.test.js'], '测试临时目录与证据');
const unitCode = captureUnits.every(code => code === 0) && tempCode === 0 && cloudUnits.every(code => code === 0) && roleMotion === 0 && gamepadUnits.every(code => code === 0) && axisFileCode === 0 && runtimeCode === 0 && shareCode === 0 &&
  updaterCode === 0 && updateUnits.every(code => code === 0) && teamCode === 0 && drawerCode === 0 && overlayPosCode === 0 && kitsCode === 0 &&
  mechanicsCode === 0 && skillsCode === 0 &&
  timelineCode === 0 && batchCode === 0 && lanesCode === 0 && marqueeCode === 0 && keysCode === 0 && timeCode === 0 && warningCode === 0 &&
  practiceCode === 0 && dataCode === 0 && packSyncCode === 0 && contractCode === 0 &&
  v4Code === 0 && browserFileCode === 0 && backupCode === 0 && i18nCode === 0 && recommendCode === 0 &&
  rotationOpsCode === 0 && rotationTimingCode === 0 && rotationStrategiesCode === 0 &&
  rotationReportCode === 0 && rotationRegressionCode === 0 &&
  teamLibraryCode === 0 &&
  themeCode === 0 && teamAxisCode === 0 && recorderCode === 0 && axisFilesCode === 0 &&
  hotkeyCode === 0 &&
  serverSecurityCode === 0 &&
  apiCode === 0 &&
  i18nDomCode === 0 &&
  settingsCode === 0 &&
  appearanceCode === 0 &&
  dependencyCode === 0 &&
  structureCode === 0 ? 0 : 1;

let e2eCode = unitOnly ? 0 : 1;
let electronPath = null;
try {
  electronPath = require('electron');
} catch (err) {
  console.error('\n✗ 未安装 Electron，跳过集成测试: ' + err.message);
}

if (electronPath && !unitOnly) {
  const overlayE2e = await run(electronPath, ['tests/e2e/overlay.test.js'], 'Electron 集成测试 · 透明悬浮窗');
  const recordFlowE2e = await run(electronPath, ['tests/e2e/recording-flow.test.js'], 'Electron 集成测试 · 悬浮窗录制准备 / 倒计时 / 录制流程');
  const recordReworkE2e = await run(electronPath, ['tests/e2e/recording-rework.test.js'], 'Electron 集成测试 · 录制返工回归（鼠标残留 / 目标文档保护）');
  const mainE2e = await run(electronPath, ['tests/e2e/main-window.test.js'], 'Electron 集成测试 · 主窗口（导航 / 队伍 / 轴编辑 / 轴文件）');
  const drawerE2e = await run(electronPath, ['tests/e2e/character-drawer.test.js'], 'Electron 集成测试 · 角色抽屉');
  const skillsE2e = await run(electronPath, ['tests/e2e/skills-bar.test.js'], 'Electron 集成测试 · 分轨、技能栏与单步编辑');
  const advancedE2e = await run(electronPath, ['tests/e2e/editor-advanced.test.js'], 'Electron 集成测试 · 批量操作与高级编辑入口');
  const keysWarningsE2e = await run(electronPath, ['tests/e2e/editor-keys-warnings.test.js'], 'Electron 集成测试 · 按键谱与警告定位');
  const practiceE2e = await run(electronPath, ['tests/e2e/practice.test.js'], 'Electron 集成测试 · 跟练预览与悬浮窗联动');
  const compatibilityE2e = await run(electronPath, ['tests/e2e/editor-compatibility.test.js'], 'Electron 集成测试 · G1 兼容与体验');
  const trayE2e = await run(electronPath, ['tests/e2e/tray.test.js'], 'Electron 集成测试 · 托盘与窗口退出');
  const updateUi = await run(electronPath, ['tests/e2e/update-settings.test.js'], 'Electron 集成测试 · 应用更新');
  const updateData = await run(electronPath, ['tests/e2e/update-data.test.js'], 'Electron 集成测试 · 更新前保存与跨端口恢复');
  const marqueeE2e = await run(electronPath, ['tests/e2e/lane-marquee.test.js'], 'Electron 集成测试 · 工作区分轨鼠标框选');
  const laneAvatarE2e = await run(electronPath, ['tests/e2e/lane-avatar-team-replace.test.js'], 'Electron 集成测试 · 分轨头像长按换位与满员替换弹窗');
  const ctrlBatchE2e = await run(electronPath, ['tests/e2e/timeline-ctrl-batch-menu.test.js'], 'Electron 集成测试 · Ctrl 多选与右键批量操作');
  const glyphs = await run(electronPath, ['tests/e2e/gamepad-glyphs.test.js'], 'Electron · 手柄键帽');
  const gamepadUi = await run(electronPath, ['tests/e2e/gamepad-settings.test.js'], 'Electron · 手柄设置');
  const gamepadEditor = await run(electronPath, ['tests/e2e/gamepad-editor.test.js'], 'Electron · 手柄编辑器');
  const gamepadRun = await run(electronPath, ['tests/e2e/gamepad-runtime.test.js'], 'Electron · 手柄正式接入');
  const cloudE2e = [
    await run(electronPath, ['tests/s4-cloud-share/run.test.js'], '云端分享 · run.test.js'),
    await run(electronPath, ['tests/e2e/cloud-share.test.js'], '云端分享 · cloud-share.test.js')
  ];
  const guideShare = await run(electronPath, ['tests/e2e/guide-share.test.js'], 'Electron · 使用文档与分享显示');
  const roleMotionE2e = await run(electronPath, ['tests/e2e/overlay-role-motion.test.js'], 'Electron · 悬浮窗角色分组与动效');
  const gamepadOverlay = await run(electronPath, ['tests/e2e/gamepad-overlay.test.js'], 'Electron · 手柄悬浮窗三布局');
  const rotationReportE2e = await run(electronPath, ['tests/e2e/rotation-report.test.js'], 'Electron · 推荐轴报告与轴文件往返');
  e2eCode = [...cloudE2e, guideShare, roleMotionE2e, gamepadOverlay, rotationReportE2e, gamepadEditor, gamepadRun, glyphs, gamepadUi, updateUi, updateData, marqueeE2e, laneAvatarE2e, ctrlBatchE2e, overlayE2e, recordFlowE2e, recordReworkE2e, mainE2e, drawerE2e, skillsE2e, advancedE2e, keysWarningsE2e, practiceE2e, compatibilityE2e, trayE2e]
    .every(code => code === 0) ? 0 : 1;
}

const ok = unitCode === 0 && e2eCode === 0;
console.log('\n' + '#'.repeat(56));
console.log(ok ? '✔ 全部测试通过' : '✘ 存在失败测试（单测 ' + unitCode + ' / 集成 ' + e2eCode + '）');
console.log('#'.repeat(56));
process.exit(ok ? 0 : 1);
