#!/usr/bin/env node
/* ============================================================
 * 一键测试入口
 *
 *   node tests/run-all.mjs        # 单测 + Electron 集成测试
 *   npm test
 *
 * 集成测试会短暂弹出一次悬浮窗（测试结束自动关闭）。
 * ============================================================ */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const unitOnly = process.argv.includes('--unit-only') || process.env.WW_UNIT_ONLY === '1';

function run(command, args, label) {
  return new Promise(resolve => {
    console.log('\n' + '='.repeat(56));
    console.log('▶ ' + label);
    console.log('='.repeat(56));

    // 某些环境（CI / 沙箱）会设 ELECTRON_RUN_AS_NODE=1，这会让 electron 退化成纯 Node
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    const child = spawn(command, args, {
      cwd: ROOT,
      stdio: 'inherit',
      windowsHide: false,
      env
    });

    child.on('error', err => {
      console.error('✗ 无法启动: ' + err.message);
      resolve(1);
    });
    child.on('close', code => resolve(code == null ? 1 : code));
  });
}

const axisFileCode = await run(process.execPath, ['tests/unit/axis-file.test.js'], '纯逻辑单测 · axis-file');
const runtimeCode = await run(process.execPath, ['tests/unit/axis-runtime.test.js'], '纯逻辑单测 · axis-runtime（P2 状态机）');
const shareCode = await run(process.execPath, ['tests/unit/share.test.js'], '纯逻辑单测 · share');
const updaterCode = await run(process.execPath, ['tests/unit/updater.test.js'], '纯逻辑单测 · updater（P4 版本检查）');
const teamCode = await run(process.execPath, ['tests/unit/team-slot.test.js'], '纯逻辑单测 · team-slot（鼠标队伍栏）');
const overlayPosCode = await run(process.execPath, ['tests/unit/overlay-position.test.js'], '纯逻辑单测 · overlay-position（多屏/DPI）');
const kitsCode = await run(process.execPath, ['tests/unit/character-kits.test.js'], '纯逻辑单测 · character-kits（角色机制数据）');
const mechanicsCode = await run(process.execPath, ['tests/unit/mechanics.test.js'], '纯逻辑单测 · mechanics（机制判定口径）');
const timelineCode = await run(process.execPath, ['tests/unit/timeline-history.test.js'], '纯逻辑单测 · timeline（撤销 / 多选 / 比例）');
const dataCode = await run(process.execPath, ['tests/unit/data-validate.test.js'], '数据校验 · characters / character-kits');
const packSyncCode = await run(process.execPath, ['tests/unit/character-pack-sync.test.js'], '数据同步 · characters.js ↔ 内置角色包');
const contractCode = await run(process.execPath, ['tests/unit/dom-contract.test.js'], '纯逻辑单测 · 模块契约（DOM id / 脚本顺序 / 跨模块导出）');
const v4Code = await run(process.execPath, ['tests/unit/v4.test.js'], '纯逻辑单测 · .wwaxis v4（变量 / 条件 / 循环轮数 / 锚点）');
const backupCode = await run(process.execPath, ['tests/unit/backup.test.js'], '纯逻辑单测 · 设置备份 / .wwteam 队伍文件');
const i18nCode = await run(process.execPath, ['tests/unit/i18n-packs.test.js'], '纯逻辑单测 · i18n / 角色数据包');
const recommendCode = await run(process.execPath, ['tests/unit/recommend.test.js'], '纯逻辑单测 · recommend（组合评分边界 / 配队库联动）');
const teamLibraryCode = await run(process.execPath, ['tests/unit/team-library.test.js'], '纯逻辑单测 · team-library（社区配队库）');
const themeCode = await run(process.execPath, ['tests/unit/theme.test.js'], '纯逻辑单测 · theme（自定义配色对比度）');
const teamAxisCode = await run(process.execPath, ['tests/unit/team-axis.test.js'], '纯逻辑单测 · team-axis（每队一份轴）');
const recorderCode = await run(process.execPath, ['tests/unit/recorder.test.js'], '纯逻辑单测 · recorder（操作录制状态机）');
const axisFilesCode = await run(process.execPath, ['tests/unit/axis-files.test.js'], '纯逻辑单测 · axis-files（自定义轴文件目录）');
const hotkeyCode = await run(process.execPath, ['tests/unit/hotkey-accel.test.js'], '纯逻辑单测 · hotkey-accel（悬浮窗快捷键）');
const serverSecurityCode = await run(process.execPath, ['tests/unit/server-security.test.js'], '纯逻辑单测 · server-security（Host / Origin / CSP）');
const apiCode = await run(process.execPath, ['tests/unit/api.test.js'], '纯逻辑单测 · api（后端健康检查）');
const i18nDomCode = await run(process.execPath, ['tests/unit/i18n-dom.test.js'], '纯逻辑单测 · i18n DOM（翻译 / 属性 / 异常数据）');
const settingsCode = await run(process.execPath, ['tests/unit/desktop-settings.test.js'], '纯逻辑单测 · settings（设置持久化 / 版本迁移）');
const appearanceCode = await run(process.execPath, ['tests/unit/overlay-appearance.test.js'], '纯逻辑单测 · overlay-appearance（玩家自定义外观）');
const structureCode = await run(process.execPath, ['tests/unit/structure-budget.test.js'], '结构预算 · 业务模块行数 / 脚本规模');
const dependencyCode = await run(process.execPath, ['tests/unit/dependency-graph.test.js'], '结构约束 · 桌面模块依赖图');
const unitCode = axisFileCode === 0 && runtimeCode === 0 && shareCode === 0 &&
  updaterCode === 0 && teamCode === 0 && overlayPosCode === 0 && kitsCode === 0 &&
  mechanicsCode === 0 &&
  timelineCode === 0 && dataCode === 0 && packSyncCode === 0 && contractCode === 0 &&
  v4Code === 0 && backupCode === 0 && i18nCode === 0 && recommendCode === 0 &&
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
  const mainE2e = await run(electronPath, ['tests/e2e/main-window.test.js'], 'Electron 集成测试 · 主窗口（导航 / 队伍 / 轴编辑 / 轴文件）');
  e2eCode = overlayE2e === 0 && mainE2e === 0 ? 0 : 1;
}

const ok = unitCode === 0 && e2eCode === 0;
console.log('\n' + '#'.repeat(56));
console.log(ok ? '✔ 全部测试通过' : '✘ 存在失败测试（单测 ' + unitCode + ' / 集成 ' + e2eCode + '）');
console.log('#'.repeat(56));
process.exit(ok ? 0 : 1);
